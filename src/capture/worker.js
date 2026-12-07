import { validateCaptureSpec } from './spec.js';
import { validateDocument } from '../model/document.js';
import { Artwork } from '../view/artwork.js';
import { captureUnavailable } from './unavailable.js';

let started = false;
self.onmessage = async ({ data }) => {
  if (started || data?.type !== 'start') return;
  started = true;
  const send = (type, fields = {}, transfer = []) =>
    self.postMessage({ type, ...fields }, transfer);
  try {
    const spec = validateCaptureSpec(data.spec);
    const document = validateDocument(data.document);
    if (
      typeof OffscreenCanvas !== 'function' ||
      typeof VideoEncoder !== 'function' ||
      typeof VideoFrame !== 'function' ||
      typeof VideoEncoder.isConfigSupported !== 'function'
    )
      throw captureUnavailable(spec.format, 'Worker video encoding is unavailable.');
    const canvas = new OffscreenCanvas(spec.width, spec.height);
    const context = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
    if (!context) throw captureUnavailable(spec.format, 'Worker canvas rendering is unavailable.');
    send('phase', { phase: 'probing' });
    const { selectEncoding, encode } = await import('./encoder.js');
    const details = [];
    const encoding = await selectEncoding(canvas, spec, ({ codecString, reason }) => {
      details.push(codecString + ': ' + reason);
      console.warn('Capture probe rejected', codecString, reason);
    });
    if (!encoding) throw captureUnavailable(spec.format, details.join(' · '));
    const artwork = new Artwork(document, context, {
      width: spec.width,
      height: spec.height,
      dpr: 1,
    });
    send('phase', { phase: 'encoding' });
    let lastProgressAt = -Infinity;
    const result = await encode({
      canvas,
      encoding,
      fps: spec.fps,
      duration: spec.duration,
      renderFrame(dt) {
        artwork.advance(dt);
        artwork.paint(dt, dt === 0);
      },
      onProgress(progress) {
        const now = performance.now();
        if (progress < 1 && now - lastProgressAt < 100) return;
        lastProgressAt = now;
        send('progress', { progress });
      },
      onPhase: (phase) => send('phase', { phase }),
    });
    send('complete', { result }, [result.buffer]);
  } catch (error) {
    send('error', { message: error.message || 'Video encoding failed.' });
  }
};
