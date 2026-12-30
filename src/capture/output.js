import { checkFields, invalid } from './validation.js';

export const RANGE = {
  type: 'object',
  additionalProperties: false,
  required: ['start', 'end'],
  properties: { start: { type: 'integer', minimum: 0 }, end: { type: 'integer', minimum: 1 } },
};
export const SHEET_FRAMES = {
  type: 'array',
  minItems: 1,
  maxItems: 12,
  uniqueItems: true,
  items: { type: 'integer', minimum: 0 },
};

export function outputRange(range, frameCount) {
  if (range === undefined) return { start: 0, end: frameCount };
  checkFields(range, RANGE.required, '/range');
  const { start, end } = range;
  if (!Number.isSafeInteger(start) || start < 0 || start >= frameCount)
    invalid('/range/start', 'Choose a visible start frame.');
  if (!Number.isSafeInteger(end) || end <= start || end > frameCount)
    invalid('/range/end', 'Exclusive end must follow start and not exceed frameCount.');
  return { start, end };
}

export function previewFrames(frames, { start, end }) {
  const count = Math.min(end - start, SHEET_FRAMES.maxItems);
  if (frames === undefined)
    return Array.from(
      { length: count },
      (_, i) => start + Math.round((i * (end - start - 1)) / Math.max(1, count - 1))
    );
  if (!Array.isArray(frames) || !frames.length || frames.length > SHEET_FRAMES.maxItems)
    invalid('/sheetFrames', 'Choose one to twelve sheet frames.');
  for (const [i, frame] of frames.entries())
    if (
      !Number.isSafeInteger(frame) ||
      frame < start ||
      frame >= end ||
      (i && frame <= frames[i - 1])
    )
      invalid('/sheetFrames/' + i, 'Choose increasing frame indices inside the output range.');
  return [...frames];
}

export function previewSize(width, height) {
  const factor = Math.min(1, 640 / Math.max(width, height));
  const even = (side) => Math.max(2, 2 * Math.round((side * factor) / 2));
  return { width: even(width), height: even(height) };
}
