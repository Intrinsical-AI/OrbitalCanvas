import { clamp } from '../model/parameters.js';

export const FORMATS = ['share', 'auto'];
export const RESOLUTIONS = {
  screen: null,
  landscape: [1920, 1080],
  square: [1080, 1080],
  feed: [1080, 1350],
  portrait: [1080, 1920],
};
export const FPS_OPTIONS = [24, 30, 60, 120];
export const MAX_DURATION = 120;
const CAPTURE_DEFAULTS = Object.freeze({
  format: 'share',
  resolution: 'screen',
  duration: 6,
  fps: 30,
});
const MAX_PIXELS = 1920 * 1080;
const MAX_SIDE = 1920;
const PIXEL_FRAME_BUDGET = MAX_PIXELS * 60 * 30;
export const PAYLOAD_LIMIT = 60 * 1024 * 1024;
export const FILE_LIMIT = 64 * 1024 * 1024;

export function captureSize(resolution, screen) {
  if (!Object.hasOwn(RESOLUTIONS, resolution)) throw new Error('Choose a capture resolution.');
  if (resolution !== 'screen') {
    const [width, height] = RESOLUTIONS[resolution];
    return { width, height };
  }
  if (![screen.width, screen.height].every((v) => Number.isFinite(v) && v > 0))
    throw new Error('The artwork has no capture size.');
  const scale = Math.min(
    1,
    MAX_SIDE / Math.max(screen.width, screen.height),
    Math.sqrt(MAX_PIXELS / (screen.width * screen.height))
  );
  return {
    width: Math.max(2, Math.floor((screen.width * scale) / 2) * 2),
    height: Math.max(2, Math.floor((screen.height * scale) / 2) * 2),
  };
}

export function captureLimit(size, fps) {
  return Math.min(MAX_DURATION, Math.floor(PIXEL_FRAME_BUDGET / (size.width * size.height * fps)));
}

/** The worker receives resolved, immutable dimensions, not a UI resolution choice. */
export function validateCaptureSpec({ width, height, fps, duration, format }) {
  if (
    ![width, height].every((v) => Number.isInteger(v) && v >= 2 && v <= MAX_SIDE && v % 2 === 0) ||
    width * height > MAX_PIXELS
  )
    throw new Error('Capture requires even dimensions up to 1920 pixels / Full HD.');
  if (!FORMATS.includes(format)) throw new Error('Choose a video format.');
  if (!FPS_OPTIONS.includes(fps)) throw new Error('Choose 24, 30, 60 or 120 FPS.');
  const limit = captureLimit({ width, height }, fps);
  if (!Number.isInteger(duration) || duration < 1 || duration > limit)
    throw new Error('Use 1–' + limit + ' seconds, or reduce FPS or resolution.');
  if (format === 'share' && fps > 60)
    throw new Error('MP4 for sharing supports up to 60 FPS. Use Automatic for 120 FPS.');
  return { width, height, fps, duration, format };
}

export function capturePreferences(saved) {
  return {
    format: FORMATS.includes(saved?.format) ? saved.format : CAPTURE_DEFAULTS.format,
    resolution: Object.hasOwn(RESOLUTIONS, saved?.resolution)
      ? saved.resolution
      : CAPTURE_DEFAULTS.resolution,
    duration: Number.isInteger(saved?.duration)
      ? clamp(saved.duration, 1, MAX_DURATION)
      : CAPTURE_DEFAULTS.duration,
    fps: FPS_OPTIONS.includes(saved?.fps) ? saved.fps : CAPTURE_DEFAULTS.fps,
  };
}
