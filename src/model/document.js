import {
  PARAMETERS,
  DEFAULTS,
  RANGE_MODES,
  clamp,
  normalizeParameter,
  requireChoice,
} from './parameters.js';

export const CAMERA_DEFAULTS = Object.freeze({
  yaw: -Math.PI / 6,
  pitch: (25 * Math.PI) / 180,
  zoom: 1,
  autoOrbit: true,
});
const PITCH_LIMIT = (89 * Math.PI) / 180;
export const VIEWS = ['2d', '3d'];
export const APPEARANCES = ['dark', 'light'];

export function wrapYaw(yaw) {
  return yaw >= -Math.PI && yaw < Math.PI
    ? yaw
    : ((((yaw + Math.PI) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) - Math.PI;
}

function fields(input, allowed, label) {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw new Error(`Invalid ${label}: expected an object.`);
  const keys = Object.keys(input);
  for (const key of keys)
    if (!Object.hasOwn(allowed, key)) throw new Error(`Unknown ${label} field "${key}".`);
  return keys;
}

function normalizeCamera(camera) {
  for (const key of ['yaw', 'pitch', 'zoom'])
    if (!Number.isFinite(camera[key])) throw new Error(`Invalid camera field "${key}".`);
  if (typeof camera.autoOrbit !== 'boolean') throw new Error('Invalid camera field "autoOrbit".');
  return {
    yaw: wrapYaw(camera.yaw),
    pitch: clamp(camera.pitch, -PITCH_LIMIT, PITCH_LIMIT),
    zoom: clamp(camera.zoom, 0.25, 3),
    autoOrbit: camera.autoOrbit,
  };
}

export function defaultDocument(appearance = 'dark') {
  return {
    version: 2,
    parameters: { ...DEFAULTS },
    view: '3d',
    rangeMode: 'safe',
    camera: { ...CAMERA_DEFAULTS },
    appearance,
  };
}

/** Complete and partial documents share the same field normalization. */
export function validateDocument(input) {
  if (!input || input.version !== 2) throw new Error('Unsupported document version.');
  const doc = defaultDocument();
  applyFields(doc, fieldChanges(doc, input), 'after');
  return doc;
}

/** Only these scalar fields (at most one nested group) participate in authored edits. */
export function fieldChanges(document, patch) {
  fields(patch, document, 'document');
  if (Object.hasOwn(patch, 'version') && patch.version !== document.version)
    throw new Error('Unsupported document version.');

  const changes = [];
  const add = (group, key, after) => {
    const before = (group ? document[group] : document)[key];
    if (before !== after) changes.push({ group, key, before, after });
  };
  const mode = Object.hasOwn(patch, 'rangeMode')
    ? requireChoice(patch.rangeMode, RANGE_MODES, 'rangeMode')
    : document.rangeMode;
  add(null, 'rangeMode', mode);
  if (Object.hasOwn(patch, 'view')) add(null, 'view', requireChoice(patch.view, VIEWS, 'view'));
  if (Object.hasOwn(patch, 'appearance'))
    add(null, 'appearance', requireChoice(patch.appearance, APPEARANCES, 'appearance'));

  const parameters = patch.parameters === undefined ? {} : patch.parameters;
  const provided = fields(parameters, PARAMETERS, 'parameter');
  for (const key of mode === document.rangeMode ? provided : Object.keys(PARAMETERS))
    add(
      'parameters',
      key,
      normalizeParameter(
        key,
        Object.hasOwn(parameters, key) ? parameters[key] : document.parameters[key],
        mode
      )
    );
  if (patch.camera !== undefined) {
    const keys = fields(patch.camera, CAMERA_DEFAULTS, 'camera');
    const camera = normalizeCamera({ ...document.camera, ...patch.camera });
    for (const key of keys) add('camera', key, camera[key]);
  }
  return changes;
}

export function applyFields(document, changes, side) {
  for (const { group, key, [side]: value } of changes)
    (group ? document[group] : document)[key] = value;
}
