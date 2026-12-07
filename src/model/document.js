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

function validateCamera(input) {
  const camera = Object.fromEntries(
    Object.entries(CAMERA_DEFAULTS).map(([key, fallback]) => [
      key,
      input?.[key] === undefined ? fallback : input[key],
    ])
  );
  if (!['yaw', 'pitch', 'zoom'].every((key) => Number.isFinite(camera[key])))
    throw new Error('Invalid camera.');
  if (typeof camera.autoOrbit !== 'boolean') throw new Error('Invalid camera motion.');
  camera.yaw = wrapYaw(camera.yaw);
  camera.pitch = clamp(camera.pitch, -PITCH_LIMIT, PITCH_LIMIT);
  camera.zoom = clamp(camera.zoom, 0.25, 3);
  return camera;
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

/** Normalize external documents once, at their entry boundary. */
export function validateDocument(input) {
  if (!input || input.version !== 2) throw new Error('Unsupported document version.');
  const doc = defaultDocument();
  doc.view = requireChoice(input.view ?? doc.view, VIEWS);
  doc.rangeMode = requireChoice(input.rangeMode ?? doc.rangeMode, RANGE_MODES);
  doc.appearance = requireChoice(input.appearance ?? doc.appearance, APPEARANCES);
  for (const key of Object.keys(PARAMETERS))
    doc.parameters[key] = normalizeParameter(
      key,
      input.parameters?.[key] ?? DEFAULTS[key],
      doc.rangeMode
    );
  doc.camera = validateCamera(input.camera);
  return doc;
}

/** Only these scalar fields (at most one nested group) participate in authored edits. */
export function fieldChanges(document, patch) {
  const changes = [];
  const add = (group, key, after) => {
    const before = (group ? document[group] : document)[key];
    if (before !== after) changes.push({ group, key, before, after });
  };
  const mode = requireChoice(patch.rangeMode ?? document.rangeMode, RANGE_MODES);
  add(null, 'rangeMode', mode);
  if ('view' in patch) add(null, 'view', requireChoice(patch.view, VIEWS));
  if ('appearance' in patch) add(null, 'appearance', requireChoice(patch.appearance, APPEARANCES));
  for (const key of mode === document.rangeMode
    ? Object.keys(patch.parameters ?? {})
    : Object.keys(PARAMETERS)) {
    if (!Object.hasOwn(PARAMETERS, key)) throw new Error('Unknown parameter.');
    add(
      'parameters',
      key,
      normalizeParameter(key, patch.parameters?.[key] ?? document.parameters[key], mode)
    );
  }
  if (patch.camera) {
    const camera = validateCamera({ ...document.camera, ...patch.camera });
    for (const key of Object.keys(camera))
      if (Object.hasOwn(patch.camera, key)) add('camera', key, camera[key]);
  }
  return changes;
}

export function applyFields(document, changes, side) {
  for (const { group, key, [side]: value } of changes)
    (group ? document[group] : document)[key] = value;
}
