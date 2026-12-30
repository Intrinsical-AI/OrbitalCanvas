import { schedule } from './schedule.js';
import { diagnostics } from './diagnostics.js';
import { checkStride, compileTracks, STRIDE, TRACK } from './tracks.js';
import { outputRange, previewFrames, previewSize } from './output.js';
import { checkFields, invalid, errorPath } from './validation.js';
import {
  CAMERA_DEFAULTS,
  CAMERA_MODES,
  VIEWS,
  APPEARANCES,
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
  forTarget('preview', { layers: { const: ['composite'] } }),
  { if: { required: ['sheetFrames'] }, then: { properties: { target: { const: 'preview' } } } },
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
    precision: { enum: ['grid', 'continuous'] },
    edgeStride: STRIDE,
    tracks: { type: 'array', items: TRACK },
    events: {
      type: 'array',
      items: {
        type: 'object',
        required: ['patch'],
        oneOf: [{ required: ['at'] }, { required: ['frame'] }],
        additionalProperties: false,
        properties: { at: { type: 'number' }, frame: { type: 'integer' }, patch: documentFields },
      },
    },
    births: {
      type: 'array',
      items: {
        oneOf: [
          { type: 'number' },
          { ...object({ frame: { type: 'integer' } }), required: ['frame'] },
        ],
      },
    },
  },
};

/**
 * @typedef {{
 *   width: number, height: number, fps: number, frameCount: number,
 *   document?: object, preRollFrames?: number, population?: string, layers?: string[],
 *   events?: Array<{at:number,patch:object}|{frame:number,patch:object}>,
 *   births?: Array<number|{frame:number}>, precision?: 'grid'|'continuous', edgeStride?:number,
 *   tracks?: Array<{field:string,interpolation:'step'|'linear'|'smooth',keys:Array<{frame:number,value:number|null}>}>
 * }} RenderJobInput
 */

/**
 * Resolve one job before allocating a canvas, creating an output, or starting a codec.
 * @param {RenderJobInput} input
 * @param {{target?: 'video' | 'layers' | 'master'|'preview', container?: string, format?: string, range?: {start:number,end:number}, sheetFrames?:number[]}} [options]
 */
export function prepareRenderJob(
  input,
  { target, container, format, range: requestedRange, sheetFrames: requestedFrames } = {}
) {
  checkFields(input, Object.keys(RENDER_JOB.properties), '');
  const {
    width,
    height,
    fps,
    frameCount,
    preRollFrames = 0,
    population = 'full',
    layers = target === 'layers' ? PASS_LAYERS : ['composite'],
    precision = 'grid',
    edgeStride,
    events = [],
    births,
  } = input;
  for (const [key, size] of Object.entries({ width, height })) {
    if (!Number.isSafeInteger(size) || size <= 0)
      invalid('/' + key, 'Choose a positive integer dimension.');
  }
  if (!FPS_OPTIONS.includes(fps)) invalid('/fps', 'Choose 24, 30, 60 or 120 FPS.');
  if (!validFrameCount(frameCount))
    invalid('/frameCount', 'Use a positive, exact number of frames.');
  const range = outputRange(requestedRange, frameCount);
  const preview = target === 'preview';
  if (!preview && requestedFrames !== undefined)
    invalid('/sheetFrames', 'Sheet frames require preview.');
  const sheetFrames = preview ? previewFrames(requestedFrames, range) : undefined;
  let video;
  if (target === 'video' || preview) {
    if (preview) container = fps > 60 ? 'webm' : 'mp4';
    video = validateCaptureSpec({
      ...(preview ? previewSize(width, height) : { width, height }),
      fps,
      frameCount: range.end - range.start,
      format: format === undefined ? (container === 'webm' || fps > 60 ? 'auto' : 'share') : format,
      container,
    });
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
  if ((target === 'video' || preview) && (layers.length !== 1 || layers[0] !== 'composite'))
    invalid(
      '/layers',
      'Video requires the composite layer. Use layers or master for separate passes.'
    );

  if (precision !== 'grid' && precision !== 'continuous')
    invalid('/precision', 'Choose grid or continuous.');
  if (edgeStride !== undefined) checkStride(edgeStride, '/edgeStride');
  const authoredTracks = structuredClone(input.tracks === undefined ? [] : input.tracks);
  const tracks = compileTracks(authoredTracks, preRollFrames, frameCount);
  const report = diagnostics();
  let document;
  try {
    document = validateDocument(input.document === undefined ? {} : input.document, precision);
  } catch (error) {
    invalid(errorPath('/document', error), error.message);
  }

  if (!Array.isArray(events)) invalid('/events', 'Events must be a list.');
  if (births !== undefined && !Array.isArray(births)) invalid('/births', 'Births must be a list.');
  if (births !== undefined && document.parameters.spawnMode !== 'generative')
    invalid('/births', 'A birth schedule requires a generative scene.');
  report.inspect(document, input.document ?? {}, [], { source: 'document' });
  const job = {
    width,
    height,
    fps,
    frameCount,
    document,
    preRollFrames,
    population,
    layers: [...layers],
    ...(input.precision !== undefined && { precision }),
    ...(edgeStride !== undefined && { edgeStride }),
    ...(input.tracks !== undefined && { tracks: authoredTracks }),
    events: structuredClone(events),
    ...(births !== undefined && { births: structuredClone(births) }),
  };
  const queue = schedule(job, tracks, report);
  return { job, queue, tracks, video, range, sheetFrames, warnings: report.warnings() };
}
