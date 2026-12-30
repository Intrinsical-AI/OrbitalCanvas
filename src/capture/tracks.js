import { CAMERA_DEFAULTS } from '../model/document.js';
import { checkFields, invalid } from './validation.js';

const numericFields = [
  ...Object.entries(CAMERA_DEFAULTS)
    .filter(([, value]) => typeof value === 'number')
    .map(([key]) => 'camera.' + key),
  ...['planeAngle', 'innerRatio', 'speed', 'size', 'lineWidth', 'chordAlpha', 'trailHalfLife'].map(
    (key) => 'parameters.' + key
  ),
];
const interpolations = ['step', 'linear', 'smooth'];
export const STRIDE = { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER };
const strideValue = { anyOf: [STRIDE, { type: 'null' }] };
export const TRACK = {
  type: 'object',
  additionalProperties: false,
  required: ['field', 'interpolation', 'keys'],
  properties: {
    field: { enum: [...numericFields, 'edgeStride'] },
    interpolation: { enum: interpolations },
    keys: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['frame', 'value'],
        properties: { frame: { type: 'integer' }, value: { type: ['number', 'null'] } },
      },
    },
  },
  if: { properties: { field: { const: 'edgeStride' } } },
  then: {
    properties: {
      interpolation: { const: 'step' },
      keys: { items: { properties: { value: strideValue } } },
    },
  },
  else: { properties: { keys: { items: { properties: { value: { type: 'number' } } } } } },
};

export function checkStride(value, path) {
  if (!Number.isSafeInteger(value) || value < 1)
    invalid(path, 'Choose a positive integer edge stride.');
}

export function checkFrame(frame, preRollFrames, frameCount, path) {
  if (!Number.isSafeInteger(frame) || frame < -preRollFrames || frame >= frameCount)
    invalid(path, 'Frame must be an integer within the simulated frames.');
}

// Shape-preserving Hermite tangents. Stop at endpoints, reversals and plateaus.
function tangent(keys, i) {
  const a = keys[i - 1],
    b = keys[i],
    c = keys[i + 1];
  if (!a || !c) return 0;
  const h = b.frame - a.frame,
    k = c.frame - b.frame;
  const left = (b.value - a.value) / h,
    right = (c.value - b.value) / k;
  if (left * right <= 0) return 0;
  const p = 2 * k + h,
    q = k + 2 * h;
  return (p + q) / (p / left + q / right);
}

export function compileTracks(tracks, preRollFrames, frameCount) {
  if (!Array.isArray(tracks)) invalid('/tracks', 'Tracks must be a list.');
  const fields = new Map();
  for (const [index, track] of tracks.entries()) {
    const path = '/tracks/' + index;
    checkFields(track, TRACK.required, path);
    const { field, interpolation, keys } = track;
    const stride = field === 'edgeStride';
    if (!TRACK.properties.field.enum.includes(field))
      invalid(path + '/field', 'Unknown track field.');
    if (!interpolations.includes(interpolation) || (stride && interpolation !== 'step'))
      invalid(
        path + '/interpolation',
        stride ? 'edgeStride requires step.' : 'Choose step, linear or smooth.'
      );
    if (!Array.isArray(keys) || !keys.length) invalid(path + '/keys', 'Supply at least one key.');
    for (const [i, key] of keys.entries()) {
      const location = path + '/keys/' + i;
      checkFields(key, ['frame', 'value'], location);
      checkFrame(key.frame, preRollFrames, frameCount, location + '/frame');
      if (i && key.frame <= keys[i - 1].frame)
        invalid(location + '/frame', 'Key frames must be strictly increasing.');
      if (stride) {
        if (key.value !== null) checkStride(key.value, location + '/value');
      } else if (
        !Number.isFinite(key.value) ||
        (i && interpolation !== 'step' && !Number.isFinite(key.value - keys[i - 1].value))
      )
        invalid(location + '/value', 'Supply finite values and intervals.');
    }
    const slopes = interpolation === 'smooth' ? keys.map((_, i) => tangent(keys, i)) : undefined;
    if (!fields.has(field)) fields.set(field, []);
    fields
      .get(field)
      .push({ index, keys, interpolation, slopes, start: keys[0].frame, end: keys.at(-1).frame });
  }
  for (const segments of fields.values()) {
    segments.sort((a, b) => a.start - b.start);
    for (let i = 1; i < segments.length; i++)
      if (segments[i].start <= segments[i - 1].end)
        invalid('/tracks/' + segments[i].index + '/keys', 'Tracks for one field must not overlap.');
  }
  return fields;
}

// Both validation and playback visit frames in increasing order. Keep one cursor
// per field, without materializing a patch for every frame of the job.
export function trackSampler(fields) {
  const cursors = Array.from(fields, ([field, segments]) => ({
    field,
    parts: field.split('.'),
    segments,
    segment: 0,
    key: 0,
  }));
  return (frame) => {
    let patch, stride;
    for (const cursor of cursors) {
      const {
        parts: [group, name],
        segments,
      } = cursor;
      while (segments[cursor.segment]?.end < frame) {
        cursor.segment++;
        cursor.key = 0;
      }
      const segment = segments[cursor.segment];
      if (!segment || frame < segment.start) continue;
      const { keys, interpolation, slopes } = segment;
      while (keys[cursor.key + 1]?.frame <= frame) cursor.key++;
      const i = cursor.key,
        a = keys[i];
      let value = a.value;
      if (frame !== a.frame && interpolation !== 'step') {
        const b = keys[i + 1],
          h = b.frame - a.frame;
        const t = (frame - a.frame) / h;
        const delta = b.value - a.value;
        value =
          interpolation === 'linear'
            ? a.value + t * delta
            : a.value +
              delta * (t * t * (3 - 2 * t)) +
              h * t * (1 - t) * ((1 - t) * slopes[i] - t * slopes[i + 1]);
      }
      if (group === 'edgeStride') stride = value;
      else {
        patch ??= {};
        (patch[group] ??= {})[name] = value;
      }
    }
    return { patch, stride };
  };
}
