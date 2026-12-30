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
  autoOrbit: /** @type {boolean} */ (true),
  mode: 'orbit',
  x: 0,
  y: 0,
  z: 0,
  freeYaw: 0,
  freePitch: 0,
  roll: 0,
  freeZoom: 1,
});
const CAMERA_ANGLES = new Set(['yaw', 'pitch', 'freeYaw', 'freePitch', 'roll']);
export const cameraToDisplay = (key, value) =>
  CAMERA_ANGLES.has(key) ? (value * 180) / Math.PI : value;
export const cameraFromDisplay = (key, value) =>
  CAMERA_ANGLES.has(key) ? value * (Math.PI / 180) : value;

const PITCH_LIMIT = (89 * Math.PI) / 180;
export const CAMERA_MODES = ['orbit', 'free'];
export const VIEWS = ['2d', '3d'];
export const APPEARANCES = ['dark', 'light'];

export function wrapYaw(yaw) {
  return yaw >= -Math.PI && yaw < Math.PI
    ? yaw
    : ((((yaw + Math.PI) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) - Math.PI;
}

function fields(input, allowed, label, parent = []) {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw Object.assign(new Error(`Invalid ${label}: expected an object.`), { fields: parent });
  const keys = Object.keys(input);
  for (const key of keys)
    if (!Object.hasOwn(allowed, key))
      throw Object.assign(new Error(`Unknown ${label} field "${key}".`), {
        fields: [...parent, key],
      });
  return keys;
}

function normalizeCamera(camera, rangeMode) {
  for (const [key, value] of Object.entries(CAMERA_DEFAULTS)) {
    if (
      typeof value === 'number'
        ? !Number.isFinite(camera[key])
        : typeof camera[key] !== typeof value
    )
      throw Object.assign(new Error(`Invalid camera field "${key}".`), { fields: ['camera', key] });
  }
  const mode = requireChoice(camera.mode, CAMERA_MODES, 'camera mode', ['camera', 'mode']);
  return {
    ...camera,
    yaw: wrapYaw(camera.yaw),
    pitch: clamp(camera.pitch, -PITCH_LIMIT, PITCH_LIMIT),
    zoom: clamp(camera.zoom, 0.25, 3),
    mode: rangeMode === 'safe' ? 'orbit' : mode,
    freeYaw: wrapYaw(camera.freeYaw),
    freePitch: wrapYaw(camera.freePitch),
    roll: wrapYaw(camera.roll),
    freeZoom: clamp(camera.freeZoom, 0.1, 8),
  };
}

export function defaultDocument(appearance = 'dark') {
  return {
    parameters: { ...DEFAULTS },
    view: '3d',
    rangeMode: 'safe',
    camera: { ...CAMERA_DEFAULTS },
    appearance,
  };
}

/** Complete and partial documents share the same field normalization. */
export function validateDocument(input, precision = 'grid') {
  const doc = defaultDocument();
  applyFields(doc, fieldChanges(doc, input, precision), 'after');
  return doc;
}

/** Only these scalar fields (at most one nested group) participate in authored edits. */
export function fieldChanges(document, patch, precision = 'grid') {
  fields(patch, document, 'document');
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
  const provided = fields(parameters, PARAMETERS, 'parameter', ['parameters']);
  for (const key of mode === document.rangeMode ? provided : Object.keys(PARAMETERS))
    add(
      'parameters',
      key,
      normalizeParameter(
        key,
        Object.hasOwn(parameters, key) ? parameters[key] : document.parameters[key],
        mode,
        precision
      )
    );
  if (patch.camera !== undefined || mode !== document.rangeMode) {
    const cameraPatch = patch.camera === undefined ? {} : patch.camera;
    fields(cameraPatch, CAMERA_DEFAULTS, 'camera', ['camera']);
    const camera = normalizeCamera({ ...document.camera, ...cameraPatch }, mode);
    for (const key of Object.keys(camera)) add('camera', key, camera[key]);
  }
  return changes;
}

export function applyFields(document, changes, side) {
  for (const { group, key, [side]: value } of changes)
    (group ? document[group] : document)[key] = value;
}
