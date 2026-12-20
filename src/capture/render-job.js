import {
  CAMERA_DEFAULTS,
  CAMERA_MODES,
  VIEWS,
  APPEARANCES,
  applyFields,
  fieldChanges,
  validateDocument,
} from '../model/document.js';
import { PARAMETERS, RANGE_MODES } from '../model/parameters.js';
import { FPS_OPTIONS, MAX_SIDE, validFrameCount, validateCaptureSpec } from './spec.js';

export const PASS_LAYERS = ['background', 'particles', 'edges'];
const LAYERS = ['composite', ...PASS_LAYERS];
const positive = { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER };
const object = (properties) => ({ type: 'object', additionalProperties: false, properties });
const documentFields = object({
  view: { enum: VIEWS },
  appearance: { enum: APPEARANCES },
  rangeMode: { enum: RANGE_MODES },
  parameters: object(
    Object.fromEntries(
      Object.entries(PARAMETERS).map(([key, spec]) => {
        if ('options' in spec) return [key, { enum: spec.options }];
        if (spec.kind === 'color')
          return [key, { type: 'string', pattern: '^(auto|#[A-Fa-f0-9]{6})$' }];
        return [key, { type: spec.kind }];
      })
    )
  ),
  camera: object(
    Object.fromEntries(
      Object.entries(CAMERA_DEFAULTS).map(([key, value]) => [
        key,
        key === 'mode' ? { enum: CAMERA_MODES } : { type: typeof value },
      ])
    )
  ),
});

const side = { type: 'integer', minimum: 2, maximum: MAX_SIDE, multipleOf: 2 };
const forTarget = (target, constraints) => ({
  if: { properties: { target: { const: target } } },
  then: { properties: { job: { properties: constraints } } },
});
export const TARGET_CONSTRAINTS = [
  forTarget('video', { width: side, height: side, layers: { const: ['composite'] } }),
  forTarget('master', { layers: { maxItems: 1 } }),
];

export const RENDER_JOB = {
  type: 'object',
  required: ['width', 'height', 'fps', 'frameCount'],
  additionalProperties: false,
  properties: {
    width: positive,
    height: positive,
    fps: { enum: FPS_OPTIONS },
    frameCount: { ...positive, maximum: Math.floor(Number.MAX_SAFE_INTEGER / 1000) },
    document: { ...documentFields, description: 'Capture document in model units.' },
    preRollFrames: {
      type: 'integer',
      minimum: 0,
      maximum: Math.floor(Number.MAX_SAFE_INTEGER / 1000) - 1,
    },
    population: { enum: ['full', 'intro'] },
    layers: { type: 'array', items: { enum: LAYERS }, minItems: 1, uniqueItems: true },
    events: {
      type: 'array',
      items: {
        type: 'object',
        required: ['at', 'patch'],
        additionalProperties: false,
        properties: { at: { type: 'number' }, patch: documentFields },
      },
    },
    births: { type: 'array', items: { type: 'number' } },
  },
};

export function invalid(path, message) {
  throw Object.assign(new Error(message), { path });
}

const pointer = (key) => '/' + key.replaceAll('~', '~0').replaceAll('/', '~1');
const errorPath = (path, error) => path + (error.fields ?? []).map(pointer).join('');

export function checkFields(value, fields, path) {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    invalid(path || '/', 'Expected a JSON object.');
  for (const key of Object.keys(value)) {
    if (!fields.includes(key)) invalid(path + pointer(key), `Unknown field "${key}".`);
  }
}

/**
 * @typedef {{
 *   width: number, height: number, fps: number, frameCount: number,
 *   document?: object, preRollFrames?: number, population?: string, layers?: string[],
 *   events?: Array<{at: number, patch: object}>, births?: number[]
 * }} RenderJobInput
 */

/**
 * Resolve one job before allocating a canvas, creating an output, or starting a codec.
 * @param {RenderJobInput} input
 * @param {{target?: 'video' | 'layers' | 'master', container?: string, format?: string}} [options]
 */
export function prepareRenderJob(input, { target, container, format } = {}) {
  checkFields(input, Object.keys(RENDER_JOB.properties), '');
  const {
    width,
    height,
    fps,
    frameCount,
    preRollFrames = 0,
    population = 'full',
    layers = target === 'layers' ? PASS_LAYERS : ['composite'],
    events = [],
    births,
  } = input;
  let video;
  if (target === 'video') {
    video = validateCaptureSpec({
      width,
      height,
      fps,
      frameCount,
      format: format === undefined ? (container === 'webm' || fps > 60 ? 'auto' : 'share') : format,
      container,
    });
  } else {
    for (const [key, size] of Object.entries({ width, height })) {
      if (!Number.isSafeInteger(size) || size <= 0)
        invalid('/' + key, 'Choose a positive integer dimension.');
    }
    if (!FPS_OPTIONS.includes(fps)) invalid('/fps', 'Choose 24, 30, 60 or 120 FPS.');
    if (!validFrameCount(frameCount))
      invalid('/frameCount', 'Use a positive, exact number of frames.');
  }
  if (
    !Number.isSafeInteger(preRollFrames) ||
    preRollFrames < 0 ||
    !Number.isSafeInteger((preRollFrames + frameCount) * 1000)
  )
    invalid('/preRollFrames', 'Use a nonnegative, exact pre-roll.');
  if (population !== 'full' && population !== 'intro')
    invalid('/population', 'Choose full or intro.');
  if (
    !Array.isArray(layers) ||
    !layers.length ||
    new Set(layers).size !== layers.length ||
    !layers.every((layer) => LAYERS.includes(layer))
  )
    invalid('/layers', 'Choose one or more distinct render layers.');
  if (target === 'master' && layers.length !== 1)
    invalid('/layers', 'Choose one layer for an FFV1 master, or omit layers for the composite.');
  if (target === 'video' && (layers.length !== 1 || layers[0] !== 'composite'))
    invalid(
      '/layers',
      'Video requires the composite layer. Use layers or master for separate passes.'
    );

  let document;
  try {
    document = validateDocument(input.document === undefined ? {} : input.document);
  } catch (error) {
    invalid(errorPath('/document', error), error.message);
  }

  if (!Array.isArray(events)) invalid('/events', 'Events must be a list.');
  if (births !== undefined && !Array.isArray(births)) invalid('/births', 'Births must be a list.');
  if (births !== undefined && document.parameters.spawnMode !== 'generative')
    invalid('/births', 'A birth schedule requires a generative scene.');
  const start = -preRollFrames / fps;
  const end = (frameCount - 1) / fps;
  const checkTime = (at, path) => {
    if (!Number.isFinite(at) || at < start || at > end)
      invalid(path, 'Event time is outside the simulated frames.');
  };

  // Check timed edits in playback order, including parameters normalized implicitly by range changes.
  const scheduled = structuredClone(events);
  const ordered = [...scheduled.entries()];
  for (const [index, event] of ordered) {
    const path = '/events/' + index;
    checkFields(event, Object.keys(RENDER_JOB.properties.events.items.properties), path);
    checkTime(event.at, path + '/at');
  }
  ordered.sort(([, a], [, b]) => a.at - b.at);
  const projected = structuredClone(document);
  for (const [index, event] of ordered) {
    const path = '/events/' + index + '/patch';
    let changes;
    try {
      changes = fieldChanges(projected, event.patch);
    } catch (error) {
      invalid(errorPath(path, error), `Event ${index}: ${error.message}`);
    }
    const fixedPopulation = projected.parameters.spawnMode === 'static';
    const rebuild = changes.find(
      ({ group, key }) =>
        group === 'parameters' && (key === 'spawnMode' || (fixedPopulation && key === 'ringCount'))
    );
    if (rebuild)
      invalid(
        path,
        `Event ${index} changes ${rebuild.key} and would restart the scene. Set the population in the initial document.`
      );
    applyFields(projected, changes, 'after');
  }
  /** @type {Array<{at: number, patch: object, birth?: never} | {at: number, birth: true, patch?: never}>} */
  const queue = ordered.map(([, event]) => event);
  for (const [index, at] of (births ?? []).entries()) {
    checkTime(at, '/births/' + index);
    queue.push({ at, birth: true });
  }
  // Stable sort preserves declaration order and puts births after simultaneous edits.
  queue.sort((a, b) => a.at - b.at);

  const job = {
    width,
    height,
    fps,
    frameCount,
    document,
    preRollFrames,
    population,
    layers: [...layers],
    events: scheduled,
    ...(births !== undefined && { births: [...births] }),
  };
  return { job, queue, video };
}
