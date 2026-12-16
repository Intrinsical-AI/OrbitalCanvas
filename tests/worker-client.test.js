import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { runVideoExport } from '../src/capture/run.js';
let workers;
class Worker {
  constructor() {
    this.terminate = vi.fn();
    this.postMessage = vi.fn();
    workers.push(this);
  }
  send(data) {
    this.onmessage?.({ data });
  }
}
beforeEach(() => {
  workers = [];
  vi.stubGlobal('Worker', Worker);
});
afterEach(() => vi.unstubAllGlobals());
const request = {
  job: { width: 640, height: 480, fps: 30, frameCount: 2, document: {} },
  format: 'share',
};
const start = (callback = vi.fn()) => {
  const abort = new AbortController();
  return { abort, pending: runVideoExport(request, abort.signal, callback) };
};
it.each(['probing', 'encoding', 'finalizing'])(
  'terminates immediately when cancelled during %s and ignores late messages',
  async (phase) => {
    const onState = vi.fn();
    const { abort, pending } = start(onState);
    const worker = workers[0];
    worker.send({ type: 'phase', phase });
    const late = worker.onmessage;
    const rejection = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    abort.abort();
    expect(worker.terminate).toHaveBeenCalledOnce();
    await rejection;
    late({ data: { type: 'complete', result: { buffer: new ArrayBuffer(1) } } });
    late({ data: { type: 'progress', progress: 1 } });
    expect(onState).toHaveBeenCalledOnce();
    expect(worker.onmessage).toBeNull();
  }
);
it('each export has its own worker, which ends after success or failure', async () => {
  const first = start();
  expect(workers[0].postMessage).toHaveBeenCalledWith({ type: 'start', ...request });
  const late = workers[0].onmessage;
  const result = { buffer: new ArrayBuffer(1), mimeType: 'video/mp4', extension: 'mp4' };
  workers[0].send({ type: 'complete', result });
  await expect(first.pending).resolves.toBe(result);
  const second = start();
  late({ data: { type: 'complete', result } });
  expect(workers[1].terminate).not.toHaveBeenCalled();
  const rejection = expect(second.pending).rejects.toThrow('flush failed');
  workers[1].send({ type: 'error', message: 'flush failed' });
  await rejection;
  for (const worker of workers) expect(worker.terminate).toHaveBeenCalledOnce();
});
it('handles script load and unreadable message failures', async () => {
  const first = start();
  let rejection = expect(first.pending).rejects.toThrow('Script failed');
  workers[0].onerror({ message: 'Script failed', preventDefault: vi.fn() });
  await rejection;
  const second = start();
  rejection = expect(second.pending).rejects.toThrow('unreadable');
  workers[1].onmessageerror();
  await rejection;
  for (const worker of workers) expect(worker.terminate).toHaveBeenCalledOnce();
});
it('cleans up if posting the request fails', async () => {
  const error = new DOMException('Cannot clone request', 'DataCloneError');
  vi.stubGlobal(
    'Worker',
    class extends Worker {
      constructor() {
        super();
        this.postMessage.mockImplementation(() => {
          throw error;
        });
      }
    }
  );
  await expect(start().pending).rejects.toBe(error);
  expect(workers[0].terminate).toHaveBeenCalledOnce();
});
it('reports missing Worker and never starts an already aborted request', async () => {
  const abort = new AbortController();
  abort.abort();
  await expect(runVideoExport(request, abort.signal, vi.fn())).rejects.toMatchObject({
    name: 'AbortError',
  });
  vi.stubGlobal('Worker', undefined);
  await expect(start().pending).rejects.toThrow('H.264/MP4 encoding is unavailable');
  expect(workers).toHaveLength(0);
});
