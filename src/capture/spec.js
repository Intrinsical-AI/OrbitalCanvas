export const FORMATS = ['share', 'auto'];
export const RESOLUTIONS = {
  screen: null,
  landscape: [1920, 1080],
  square: [1080, 1080],
  feed: [1080, 1350],
  portrait: [1080, 1920],
};
export const FPS_OPTIONS = [24, 30, 60, 120];
const RECOMMENDED_DURATION = 120;
const CAPTURE_DEFAULTS = Object.freeze({
  format: 'share',
  resolution: 'screen',
  duration: 6,
  fps: 30,
});
const MAX_PIXELS = 1920 * 1080;
export const MAX_SIDE = 1920;
const PIXEL_FRAME_BUDGET = MAX_PIXELS * 60 * 30;
export const PAYLOAD_LIMIT = 60 * 1024 * 1024;
export const FILE_LIMIT = 64 * 1024 * 1024;

export function captureSize(resolution, screen) {
  if (typeof resolution !== 'string' || !Object.hasOwn(RESOLUTIONS, resolution))
    throw new Error('Choose a capture resolution.');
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

export function recommendedDuration(size, fps) {
  return Math.min(
    RECOMMENDED_DURATION,
    Math.floor(PIXEL_FRAME_BUDGET / (size.width * size.height * fps))
  );
}

export function validFrameCount(frameCount) {
  return (
    Number.isSafeInteger(frameCount) && frameCount > 0 && Number.isSafeInteger(frameCount * 1000)
  );
}

export function framesFromSeconds(duration, fps) {
  if (!Number.isFinite(duration)) return NaN;
  const count = Math.round(duration * fps);
  return validFrameCount(count) && count / fps === duration ? count : NaN;
}

function invalidCapture(path, message) {
  throw Object.assign(new Error(message), { path });
}

/**
 * The worker receives resolved, immutable dimensions, not a UI resolution choice.
 * @param {{width: number, height: number, fps: number, frameCount: number, format: string, container?: string}} options
 */
export function validateCaptureSpec({ width, height, fps, frameCount, format, container }) {
  for (const [key, side] of Object.entries({ width, height })) {
    if (!Number.isInteger(side) || side < 2 || side > MAX_SIDE || side % 2 !== 0)
      invalidCapture(
        '/' + key,
        `Capture requires even dimensions up to ${MAX_SIDE} pixels / Full HD.`
      );
  }
  if (width * height > MAX_PIXELS) invalidCapture('/', 'Capture area exceeds Full HD.');
  if (!FORMATS.includes(format)) invalidCapture('/format', 'Choose a video format.');
  if (!FPS_OPTIONS.includes(fps)) invalidCapture('/fps', 'Choose 24, 30, 60 or 120 FPS.');
  if (!validFrameCount(frameCount))
    invalidCapture('/frameCount', 'Use a positive, exact number of frames.');
  if (format === 'share' && fps > 60)
    invalidCapture('/fps', 'MP4 for sharing supports up to 60 FPS. Use Automatic for 120 FPS.');
  if (
    container !== undefined &&
    container !== 'mp4' &&
    !(container === 'webm' && format === 'auto')
  )
    invalidCapture('/container', 'Choose a container supported by the video format.');
  return { width, height, fps, frameCount, format, ...(container && { container }) };
}

export function capturePreferences(saved) {
  const fps = FPS_OPTIONS.includes(saved?.fps) ? saved.fps : CAPTURE_DEFAULTS.fps;
  return {
    format: FORMATS.includes(saved?.format) ? saved.format : CAPTURE_DEFAULTS.format,
    resolution:
      typeof saved?.resolution === 'string' && Object.hasOwn(RESOLUTIONS, saved.resolution)
        ? saved.resolution
        : CAPTURE_DEFAULTS.resolution,
    duration: Number.isNaN(framesFromSeconds(saved?.duration, fps))
      ? CAPTURE_DEFAULTS.duration
      : saved.duration,
    fps,
  };
}
