import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { defaultDocument } from '../src/model/document.js';
const mocks = vi.hoisted(() => ({
  select: vi.fn(),
  encode: vi.fn(),
  advance: vi.fn(),
  paint: vi.fn(),
  artwork: vi.fn(),
  context: vi.fn(),
}));
vi.mock('../src/capture/encoder.js', () => ({
  selectEncoding: mocks.select,
  encode: mocks.encode,
}));
vi.mock('../src/view/artwork.js', () => ({
  Artwork: class {
    constructor(...args) {
      mocks.artwork(...args);
    }
    scene = { time: 0 };
    advance(dt, ...args) {
      this.scene.time += dt;
      mocks.advance(dt, ...args);
    }
    paint = mocks.paint;
  },
}));
let scope;
const selected = {
  codec: 'avc',
  options: {
    fullCodecString: 'avc1.42e01e',
    bitrate: 1000000,
    keyFrameInterval: 2,
    alpha: 'discard',
  },
};
beforeEach(() => {
  vi.resetModules();
  for (const fn of Object.values(mocks)) fn.mockReset();
  mocks.context.mockImplementation(function () {
    return { canvas: this };
  });
  scope = { postMessage: vi.fn() };
  vi.stubGlobal('self', scope);
  vi.stubGlobal(
    'OffscreenCanvas',
    class {
      constructor(width, height) {
        this.width = width;
        this.height = height;
      }
      getContext(...args) {
        return mocks.context.call(this, ...args);
      }
    }
  );
  vi.stubGlobal(
    'VideoEncoder',
    class {
      static isConfigSupported() {}
    }
  );
  vi.stubGlobal('VideoFrame', class {});
  mocks.select.mockResolvedValue(selected);
  mocks.encode.mockImplementation(async ({ frames, onProgress, onPhase }) => {
    for await (const frame of frames) expect(frame.index).toBeLessThan(2);
    onProgress(1);
    onPhase('finalizing');
    return { buffer: new ArrayBuffer(1), mimeType: 'video/mp4', extension: 'mp4' };
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const request = () => ({
  type: 'start',
  format: 'share',
  job: { width: 640, height: 480, fps: 30, frameCount: 2, document: defaultDocument() },
});
async function run(data = request()) {
  await import('../src/capture/worker.js');
  await scope.onmessage({ data });
}
it('uses an independent artwork, exact selected options and transfers only the finished result', async () => {
  await run();
  expect(mocks.artwork).toHaveBeenCalledOnce();
  expect(mocks.context).toHaveBeenCalledOnce();
  expect(mocks.context).toHaveBeenCalledWith('2d', {
    alpha: false,
    willReadFrequently: true,
  });
  expect(mocks.artwork).toHaveBeenCalledWith(
    defaultDocument(),
    mocks.context.mock.results[0].value,
    { width: 640, height: 480, dpr: 1 },
    'full'
  );
  const [canvas] = mocks.select.mock.calls[0];
  expect(mocks.context.mock.results[0].value.canvas).toBe(canvas);
  expect(mocks.encode.mock.calls[0][0].canvas).toBe(canvas);
  expect(mocks.advance.mock.calls).toEqual([
    [0, false, true],
    [1 / 30, false, true],
  ]);
  expect(mocks.paint.mock.calls).toEqual([
    [0, true, expect.objectContaining({ edgePeriod: 0, time: 0 })],
    [1 / 30, false, expect.objectContaining({ edgePeriod: 0, time: 1 / 30 })],
  ]);
  expect(mocks.encode).toHaveBeenCalledWith(
    expect.objectContaining({ encoding: selected, fps: 30, frameCount: 2 })
  );
  const [message, transfer] = scope.postMessage.mock.calls.at(-1);
  expect(message).toMatchObject({
    type: 'complete',
    result: { mimeType: 'video/mp4', extension: 'mp4' },
  });
  expect(transfer).toEqual([message.result.buffer]);
  expect(scope.postMessage.mock.calls.map(([m]) => m.type)).toEqual([
    'phase',
    'phase',
    'progress',
    'phase',
    'complete',
  ]);
});
it.each(['VideoEncoder', 'VideoFrame', 'OffscreenCanvas'])(
  'reports missing %s before probing',
  async (name) => {
    vi.stubGlobal(name, undefined);
    await run();
    expect(scope.postMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: 'error', message: expect.stringContaining('unavailable') }),
      []
    );
    expect(mocks.select).not.toHaveBeenCalled();
  }
);
it('reports missing worker rendering context', async () => {
  vi.stubGlobal(
    'OffscreenCanvas',
    class {
      getContext() {
        return null;
      }
    }
  );
  await run();
  expect(scope.postMessage).toHaveBeenLastCalledWith(
    expect.objectContaining({
      type: 'error',
      message: expect.stringContaining('Canvas rendering'),
    }),
    []
  );
});
it('reports rejected configurations before creating the exported artwork', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  mocks.select.mockImplementation(async (_, __, report) => {
    report({ codecString: 'avc1.4d0028', reason: 'no avcC' });
    return null;
  });
  await run();
  expect(scope.postMessage).toHaveBeenLastCalledWith(
    expect.objectContaining({
      type: 'error',
      message: expect.stringContaining('avc1.4d0028: no avcC'),
    }),
    []
  );
  expect(mocks.artwork).not.toHaveBeenCalled();
});
it('reports encode failures without attempting a different strategy', async () => {
  mocks.encode.mockRejectedValue(new Error('flush failed'));
  await run();
  expect(scope.postMessage).toHaveBeenLastCalledWith(
    { type: 'error', message: 'flush failed' },
    []
  );
  expect(mocks.select).toHaveBeenCalledOnce();
});
it('rejects invalid spec before allocating and ignores a second start', async () => {
  const data = request();
  data.job.frameCount = 0;
  await run(data);
  await scope.onmessage({ data: request() });
  expect(scope.postMessage).toHaveBeenCalledOnce();
  expect(mocks.select).not.toHaveBeenCalled();
});

it('rejects isolated video layers before allocating a surface', async () => {
  const data = request();
  data.job.layers = ['particles'];
  await run(data);
  expect(scope.postMessage.mock.calls[0][0].message).toContain('composite');
  expect(mocks.context).not.toHaveBeenCalled();
});
