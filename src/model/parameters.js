const DEG = Math.PI / 180;
const degrees = { toInternal: (v) => v * DEG, toDisplay: (v) => v / DEG };
const percent = { toInternal: (v) => v / 100, toDisplay: (v) => v * 100 };
const number = (value, min, max, step, experimentalMax, options = {}) => ({
  kind: 'number',
  value,
  min,
  max,
  step,
  experimentalMax,
  ...options,
});
const choice = (value, options) => ({ kind: 'choice', value, options });

/** Authored values use world units, radians and seconds, except the chord period (ms).
 * Numeric bounds and steps are in display units. Presentation is not part of the model. */
export const PARAMETERS = {
  spawnMode: choice('generative', ['generative', 'static']),
  numPoints: number(72, 3, 128, 1, 240),
  speed: number(0.5, 0, 2.5, 0.05, 4),
  size: number(3, 1, 7, 0.5, 12),
  lineWidth: number(1, 0.5, 5, 0.1, 12),
  chordAlpha: number(0.14, 0, 0.6, 0.01, 1),
  planeAngle: number(15 * DEG, 0, 120, 1, 270, degrees),
  innerRatio: number(0.1, 0, 80, 1, 95, percent),
  ringSpacing: number(0.08, 1, 25, 0.5, 50, {
    ...percent,
    experimentalMin: 0.5,
    spawnMode: 'generative',
  }),
  circleInterval: number(0.8, 0.2, 6, 0.1, 15, { spawnMode: 'generative' }),
  fadeDuration: number(1, 0, 1.2, 0.01, 6, { spawnMode: 'generative' }),
  // Safe reserves six slots for outgoing rings: (25 + 6) × 128 < 4000.
  maxRings: number(12, 1, 25, 1, 48, { spawnMode: 'generative' }),
  ringCount: number(12, 1, 28, 1, 48, { spawnMode: 'static' }),
  edgeFrequency: number(3500, 200, 7000, 100, 12000),
  trailHalfLife: number(0.12, 0, 1, 0.01, 3),
  color: { kind: 'color', value: 'auto' },
  shape: choice('icosahedron', [
    'icosahedron',
    'disc',
    'triangle',
    'square',
    'diamond',
    'wireframe',
  ]),
  chromaticChords: { kind: 'boolean', value: false },
  continuousChords: { kind: 'boolean', value: false },
  glow: { kind: 'boolean', value: false },
};
export const DEFAULTS = Object.freeze(
  Object.fromEntries(Object.entries(PARAMETERS).map(([key, spec]) => [key, spec.value]))
);
export const RANGE_MODES = ['safe', 'experimental'];

export const PRESETS = [
  { id: 'default', label: 'Default', values: {} },
  {
    id: 'armature',
    label: 'Armature',
    values: {
      numPoints: 24,
      planeAngle: 72 * DEG,
      ringSpacing: 0.11,
      maxRings: 8,
      ringCount: 8,
      speed: 0.2,
      size: 4.5,
      chordAlpha: 0.05,
      trailHalfLife: 0.03,
      edgeFrequency: 5200,
    },
  },
  {
    id: 'weave',
    label: 'Weave',
    values: {
      numPoints: 118,
      planeAngle: 8 * DEG,
      ringSpacing: 0.03,
      maxRings: 18,
      ringCount: 18,
      speed: 0.35,
      size: 1,
      lineWidth: 0.5,
      chordAlpha: 0.05,
      trailHalfLife: 0.19,
      edgeFrequency: 900,
    },
  },
  {
    id: 'exposure',
    label: 'Exposure',
    values: {
      numPoints: 60,
      planeAngle: 30 * DEG,
      ringSpacing: 0.065,
      maxRings: 14,
      ringCount: 14,
      speed: 1.7,
      size: 2,
      chordAlpha: 0,
      trailHalfLife: 0.38,
      edgeFrequency: 2400,
    },
  },
];

export const presetValues = (preset) => ({ ...DEFAULTS, ...preset.values });
export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export function requireChoice(value, allowed, field, fields = [field]) {
  if (!allowed.includes(value))
    throw Object.assign(new Error(`Invalid ${field}: expected ${allowed.join(' or ')}.`), {
      fields,
    });
  return value;
}

export function rangeBounds(key, mode) {
  const { min, max, step, experimentalMin, experimentalMax } = PARAMETERS[key];
  return mode === 'experimental'
    ? { min: experimentalMin ?? min, max: experimentalMax, step }
    : { min, max, step };
}

function snap(key, value, mode) {
  const { min, max, step } = rangeBounds(key, mode);
  const decimals = String(step).split('.')[1]?.length ?? 0;
  const snapped = Math.round(clamp(value, min, max) / step) * step;
  return clamp(Number(snapped.toFixed(decimals)), min, max);
}

export function displayValue(key, value, mode) {
  const spec = PARAMETERS[key];
  if (spec.kind !== 'number') return value;
  return snap(key, spec.toDisplay ? spec.toDisplay(value) : value, mode);
}

export function fromDisplay(key, value, mode) {
  const spec = PARAMETERS[key];
  if (spec.kind !== 'number') return normalizeParameter(key, value, mode);
  const numeric =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim()
        ? Number(value)
        : NaN;
  if (!Number.isFinite(numeric))
    throw Object.assign(new Error(`Invalid numeric parameter "${key}".`), {
      fields: ['parameters', key],
    });
  const snapped = snap(key, numeric, mode);
  return spec.toInternal ? spec.toInternal(snapped) : snapped;
}

// Render jobs can bypass the editor grid, but counts and bounds still apply.
const counts = new Set(['numPoints', 'maxRings', 'ringCount']);
export function boundParameter(key, value, mode) {
  const { min, max } = rangeBounds(key, mode);
  const { toInternal } = PARAMETERS[key];
  return toInternal ? clamp(value, toInternal(min), toInternal(max)) : clamp(value, min, max);
}

export function normalizeParameter(key, value, mode, precision = 'grid') {
  const spec = PARAMETERS[key];
  switch (spec.kind) {
    case 'number':
      if (!Number.isFinite(value))
        throw Object.assign(new Error(`Invalid numeric parameter "${key}".`), {
          fields: ['parameters', key],
        });
      if (precision === 'continuous' && !counts.has(key)) return boundParameter(key, value, mode);
      return fromDisplay(key, spec.toDisplay ? spec.toDisplay(value) : value, mode);
    case 'choice':
      return requireChoice(value, spec.options, `parameter "${key}"`, ['parameters', key]);
    case 'boolean':
      if (typeof value !== 'boolean')
        throw Object.assign(new Error(`Invalid switch "${key}".`), { fields: ['parameters', key] });
      return value;
    case 'color':
      if (typeof value !== 'string' || (value !== 'auto' && !/^#[0-9a-f]{6}$/i.test(value)))
        throw Object.assign(new Error(`Invalid colour "${key}".`), { fields: ['parameters', key] });
      return value.toLowerCase();
  }
}

/** Vary active numeric parameters, leaving colour, shape and camera alone. */
export function varyValues(parameters, mode, strength, rng = Math.random) {
  return Object.fromEntries(
    Object.entries(PARAMETERS)
      .filter(
        ([, spec]) =>
          spec.kind === 'number' &&
          (!('spawnMode' in spec) || !spec.spawnMode || spec.spawnMode === parameters.spawnMode)
      )
      .map(([key]) => {
        const { min, max } = rangeBounds(key, mode);
        const display = displayValue(key, parameters[key], mode);
        return [key, fromDisplay(key, display + (2 * rng() - 1) * (max - min) * strength, mode)];
      })
  );
}
