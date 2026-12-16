/// <reference lib="webworker" />

import { encodeVideo } from './video.js';
import { prepareRenderJob } from './render-job.js';

const scope = /** @type {DedicatedWorkerGlobalScope} */ (/** @type {unknown} */ (self));
let started = false;
scope.onmessage = async ({ data }) => {
  if (started || data?.type !== 'start') return;
  started = true;
  const send = (type, fields = {}, transfer = []) =>
    scope.postMessage({ type, ...fields }, transfer);
  try {
    let lastProgressAt = -Infinity;
    const prepared = prepareRenderJob(data.job, { target: 'video', format: data.format });
    const result = await encodeVideo(prepared, {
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
