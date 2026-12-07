import { captureUnavailable } from './unavailable.js';

/** Each call owns one worker. Abort releases it synchronously, including native flush. */
export function runVideoExport(request, signal, onState) {
  if (signal.aborted) return Promise.reject(signal.reason);
  if (typeof Worker !== 'function')
    return Promise.reject(
      captureUnavailable(request.spec.format, 'This browser cannot start a capture worker.')
    );
  let worker;
  try {
    worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  } catch {
    return Promise.reject(
      captureUnavailable(request.spec.format, 'This browser could not start a capture worker.')
    );
  }
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error, result) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', abort);
      worker.onmessage = worker.onerror = worker.onmessageerror = null;
      worker.terminate();
      if (error) reject(error);
      else resolve(result);
    };
    const abort = () => finish(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    worker.onmessage = ({ data }) => {
      if (settled || !data) return;
      if (data.type === 'complete') finish(null, data.result);
      else if (data.type === 'error') finish(new Error(data.message || 'Video encoding failed.'));
      else if (data.type === 'phase' || data.type === 'progress') onState(data);
    };
    worker.onerror = (event) => {
      event.preventDefault();
      finish(new Error(event.message || 'The capture worker failed to load or encode.'));
    };
    worker.onmessageerror = () =>
      finish(new Error('The capture worker returned an unreadable result.'));
    try {
      worker.postMessage({ type: 'start', ...request });
    } catch (error) {
      finish(error);
    }
  });
}
