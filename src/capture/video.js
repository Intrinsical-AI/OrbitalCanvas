import { captureUnavailable } from './unavailable.js';
import { renderPreparedFrames } from './render-frames.js';

/**
 * Negotiate the same codecs for the worker and the headless renderer.
 * @param {ReturnType<import('./render-job.js').prepareRenderJob>} prepared
 * @param {import('./encoder.js').VideoCallbacks & {direct?: Parameters<typeof renderPreparedFrames>[1], onFrame?: (index: number, canvas:OffscreenCanvas)=>void}} [options]
 */
export async function encodeVideo(prepared, { direct, onPhase, onProgress, onFrame } = {}) {
  const { video: spec } = prepared;
  if (
    typeof OffscreenCanvas !== 'function' ||
    typeof VideoEncoder !== 'function' ||
    typeof VideoFrame !== 'function' ||
    typeof VideoEncoder.isConfigSupported !== 'function'
  )
    throw captureUnavailable(spec.format, 'WebCodecs video encoding is unavailable.');

  const canvas = new OffscreenCanvas(spec.width, spec.height);
  const context = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
  if (!context) throw captureUnavailable(spec.format, 'Canvas rendering is unavailable.');
  onPhase?.('probing');
  const { selectEncoding, encode } = await import('./encoder.js');
  const details = [];
  const encoding = await selectEncoding(canvas, spec, ({ codecString, reason }) => {
    details.push(codecString + ': ' + reason);
    console.warn('Capture probe rejected', codecString, reason);
  });
  if (!encoding) throw captureUnavailable(spec.format, details.join(' · '));

  onPhase?.('encoding');
  // The probe only reads the surface. The first simulated frame clears it.
  async function* outputFrames() {
    for await (const frame of renderPreparedFrames(prepared, direct, context)) {
      onFrame?.(frame.index, canvas);
      const index = frame.index - prepared.range.start;
      yield { index, time: index / spec.fps };
    }
  }
  return encode({ canvas, encoding, ...spec, frames: outputFrames(), onProgress, onPhase });
}
