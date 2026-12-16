import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { encode, selectEncoding } from '../src/capture/encoder.js';

const mocks = vi.hoisted(() => ({
  start: vi.fn(),
  add: vi.fn(),
  finalize: vi.fn(),
  cancel: vi.fn(),
  accept: vi.fn(),
  sources: [],
  tracks: [],
  emit: true,
  notify: null,
  metadata: null,
  buffer: new ArrayBuffer(1),
}));
vi.mock('mediabunny', () => ({
  BufferTarget: class {
    get buffer() {
      return mocks.buffer;
    }
  },
  CanvasSource: class {
    constructor(canvas, options) {
      this.canvas = canvas;
      this.options = options;
      mocks.notify = options.onEncodedPacket;
      mocks.sources.push(this);
    }
    async add(...args) {
      if (!mocks.accept(this.options.codec, this.options.fullCodecString))
        throw new Error('Unsupported encoder');
      await mocks.add(...args);
      if (mocks.emit) this.options.onEncodedPacket({ data: { byteLength: 1 } }, mocks.metadata?.());
    }
  },
  Output: class {
    constructor({ format }) {
      this.format = format;
    }
    start = mocks.start;
    finalize = mocks.finalize;
    cancel = mocks.cancel;
    addVideoTrack(source, metadata) {
      mocks.tracks.push({ source, metadata });
    }
  },
  Mp4OutputFormat: class {
    mimeType = 'video/mp4';
  },
  WebMOutputFormat: class {
    mimeType = 'video/webm';
  },
}));
const canvas = { width: 1920, height: 1080 };
const select = (options = {}, failure, surface = canvas) =>
  selectEncoding(surface, { fps: 30, format: 'share', ...options }, failure);
const tried = () => mocks.sources.map((s) => s.options.codec);
const strings = () => mocks.sources.map((s) => s.options.fullCodecString);
const accept = (codec) => mocks.accept.mockImplementation((candidate) => candidate === codec);
const acceptProfile = (prefix) =>
  mocks.accept.mockImplementation((codec, string) => codec === 'avc' && string.startsWith(prefix));
function input(encoding, { fps = 30, frameCount = 2 * fps, ...overrides } = {}) {
  const consume = vi.fn();
  function* frames() {
    for (let index = 0; index < frameCount; index++) {
      consume(index);
      yield { index, time: index / fps };
    }
  }
  return {
    canvas,
    encoding,
    fps,
    frameCount,
    frames: frames(),
    consume,
    onProgress: vi.fn(),
    onPhase: vi.fn(),
    ...overrides,
  };
}
async function prepared(codec = 'vp9') {
  accept(codec);
  const encoding = await select({ format: 'auto' });
  for (const key of ['start', 'add', 'finalize', 'cancel']) mocks[key].mockClear();
  return encoding;
}
beforeEach(() => {
  for (const key of ['start', 'add', 'finalize', 'cancel'])
    mocks[key].mockReset().mockResolvedValue(undefined);
  mocks.accept.mockReset().mockReturnValue(true);
  mocks.sources.length = mocks.tracks.length = 0;
  mocks.emit = true;
  mocks.metadata = null;
  mocks.buffer = new ArrayBuffer(1);
});
afterEach(() => vi.restoreAllMocks());

it('tries only the three H.264 profiles for Sharing, and reports every refusal', async () => {
  mocks.accept.mockReturnValue(false);
  const failure = vi.fn();
  expect(await select({}, failure)).toBeNull();
  expect(strings()).toEqual(['avc1.4d0028', 'avc1.640028', 'avc1.42e028']);
  expect(tried()).toEqual(['avc', 'avc', 'avc']);
  expect(mocks.cancel).toHaveBeenCalledTimes(3);
  expect(failure.mock.calls.map(([f]) => f)).toEqual(
    strings().map((codecString) => ({ codec: 'avc', codecString, reason: 'Unsupported encoder' }))
  );
});
it.each(['av1', 'vp9', 'vp8', null])(
  'negotiates Automatic to %s in the configured order',
  async (codec) => {
    accept(codec);
    const result = await select({ format: 'auto' });
    expect(result?.codec ?? null).toBe(codec);
    const list = ['avc', 'avc', 'avc', 'av1', 'vp9', 'vp8'];
    expect(tried()).toEqual(codec ? list.slice(0, list.indexOf(codec) + 1) : list);
  }
);
it('selects a working constrained baseline profile and reuses its exact encoder options', async () => {
  acceptProfile('avc1.42e0');
  const encoding = await select({ fps: 60 });
  expect(strings()).toEqual(['avc1.4d002a', 'avc1.64002a', 'avc1.42e02a']);
  expect(encoding.options.fullCodecString).toBe('avc1.42e02a');
  const probe = mocks.sources.at(-1);
  await encode(input(encoding, { fps: 60, frameCount: 60 }));
  expect(mocks.sources.at(-1).options).toEqual({
    ...probe.options,
    onEncodedPacket: expect.any(Function),
  });
});
it('stops probing as soon as Main works', async () => {
  expect((await select()).codec).toBe('avc');
  expect(strings()).toEqual(['avc1.4d0028']);
});

it('repairs metadata in the probe and the final output before the muxer sees it', async () => {
  const original =
    '014d401e0301001867674d401eeca0e857dd420000030002003d09001e2c5b2c0100056868ebecb2';
  const fixed = '014d401effe10017674d401eeca0e857dd420000030002003d09001e2c5b2c01000468ebecb2';
  const configs = [];
  mocks.metadata = () => {
    const config = { description: Buffer.from(original, 'hex') };
    configs.push(config);
    return { decoderConfig: config };
  };
  const encoding = await select();
  await encode(input(encoding, { fps: 30, frameCount: 30 }));
  expect(configs).toHaveLength(31);
  expect(configs.map(({ description }) => Buffer.from(description).toString('hex'))).toEqual(
    Array(31).fill(fixed)
  );
});

it('rejects invalid H.264 metadata without changing the configured fallback policy', async () => {
  mocks.metadata = () => ({ decoderConfig: { description: Uint8Array.of(1) } });
  const failure = vi.fn();
  expect(await select({}, failure)).toBeNull();
  expect(mocks.cancel).toHaveBeenCalledTimes(3);
  expect(mocks.finalize).not.toHaveBeenCalled();
  expect(failure).toHaveBeenCalledWith(
    expect.objectContaining({ reason: expect.stringContaining('invalid H.264 configuration') })
  );
  expect((await select({ format: 'auto' })).codec).toBe('av1');
});

it('rejects invalid metadata emitted during finalization', async () => {
  const encoding = await select();
  mocks.finalize.mockImplementation(async () =>
    mocks.notify({ data: { byteLength: 1 } }, { decoderConfig: { description: Uint8Array.of(1) } })
  );
  await expect(encode(input(encoding))).rejects.toThrow('invalid H.264 configuration');
  expect(mocks.cancel).toHaveBeenCalledOnce();
});
it('reports finalized probes without encoded packets', async () => {
  mocks.emit = false;
  const failure = vi.fn();
  expect(await select({ format: 'auto' }, failure)).toBeNull();
  expect(mocks.finalize).toHaveBeenCalledTimes(6);
  expect(failure).toHaveBeenLastCalledWith({
    codec: 'vp8',
    codecString: 'vp8',
    reason: 'The encoder produced no output for a test frame.',
  });
});
it.each([
  ['avc', 24, 'avc1.4d0028', 4800000],
  ['avc', 30, 'avc1.4d0028', 6000000],
  ['avc', 60, 'avc1.4d002a', 12000000],
  ['avc', 120, 'avc1.4d0033', 24000000],
  ['av1', 24, 'av01.0.08M.08', 1920000],
  ['av1', 30, 'av01.0.08M.08', 2400000],
  ['av1', 60, 'av01.0.09M.08', 4800000],
  ['av1', 120, 'av01.0.12M.08', 9600000],
])(
  'uses identical probe and output policy for 1080p %s at %i FPS',
  async (codec, fps, fullCodecString, bitrate) => {
    accept(codec);
    const encoding = await select({ fps, format: 'auto' });
    const probe = mocks.sources.at(-1);
    const result = await encode(input(encoding, { fps, frameCount: fps }));
    const output = mocks.sources.at(-1);
    for (const source of [probe, output]) {
      expect(source.canvas).toBe(canvas);
      expect(source.options).toEqual({
        codec,
        fullCodecString,
        bitrate,
        alpha: 'discard',
        keyFrameInterval: 2,
        onEncodedPacket: expect.any(Function),
      });
      expect(mocks.tracks.find((t) => t.source === source).metadata).toEqual({ frameRate: fps });
    }
    expect(result).toMatchObject({ extension: 'mp4', mimeType: 'video/mp4' });
  }
);
it.each([
  ['avc', 1080, 1920, 60, 'avc1.4d002a'],
  ['av1', 1080, 1920, 60, 'av01.0.09M.08'],
  ['avc', 640, 480, 30, 'avc1.4d001e'],
  ['avc', 640, 480, 60, 'avc1.4d001f'],
  ['avc', 640, 480, 120, 'avc1.4d0020'],
  ['av1', 640, 480, 30, 'av01.0.04M.08'],
  ['av1', 1280, 720, 30, 'av01.0.05M.08'],
  ['av1', 1280, 720, 60, 'av01.0.08M.08'],
  ['avc', 1920, 80, 30, 'avc1.4d001f'],
])(
  'selects the correct %s level for %i×%i at %i FPS',
  async (codec, width, height, fps, fullCodecString) => {
    accept(codec);
    const selected = await select({ fps, format: 'auto' }, undefined, { width, height });
    expect(selected.options.fullCodecString).toBe(fullCodecString);
  }
);
it.each(['vp9', 'vp8'])(
  'probes %s with actual frame timing and key-frame interval',
  async (codec) => {
    accept(codec);
    const selected = await select({ fps: 120, format: 'auto' });
    expect(selected.options.keyFrameInterval).toBe(2);
    expect(mocks.add).toHaveBeenCalledWith(0, 1 / 120);
    expect(mocks.finalize).toHaveBeenCalledOnce();
    const result = await encode(input(selected, { fps: 120, frameCount: 120 }));
    expect(result).toMatchObject({ mimeType: 'video/webm', extension: 'webm' });
  }
);
it.each([24, 30, 60, 120])(
  'encodes exactly 31 frames at %i FPS with time zero as the first frame',
  async (fps) => {
    const encoding = await prepared();
    const job = input(encoding, { fps, frameCount: 31 });
    const result = await encode(job);
    expect(job.consume).toHaveBeenCalledTimes(31);
    expect(job.consume).toHaveBeenNthCalledWith(1, 0);
    expect(job.consume).toHaveBeenLastCalledWith(30);
    expect(mocks.add).toHaveBeenNthCalledWith(1, 0, 1 / fps);
    expect(mocks.add.mock.calls.at(-1)[0]).toBeCloseTo(30 / fps, 12);
    expect(job.onProgress).toHaveBeenLastCalledWith(1);
    expect(job.onPhase).toHaveBeenCalledWith('finalizing');
    expect(mocks.finalize).toHaveBeenCalledOnce();
    expect(result.buffer.byteLength).toBeGreaterThan(0);
  }
);
it.each(['add', 'finalize'])('bounds actual payload including %s packets', async (phase) => {
  const encoding = await prepared();
  mocks[phase].mockImplementation(async () =>
    mocks.notify({ data: { byteLength: 60 * 1024 * 1024 + 1 } })
  );
  await expect(encode(input(encoding))).rejects.toThrow('60 MiB limit');
  expect(mocks.cancel).toHaveBeenCalledOnce();
  if (phase === 'add') expect(mocks.finalize).not.toHaveBeenCalled();
});
it('guards the final file size and empty output', async () => {
  const encoding = await prepared();
  mocks.buffer = { byteLength: 64 * 1024 * 1024 + 1 };
  await expect(encode(input(encoding))).rejects.toThrow('64 MiB');
  mocks.buffer = new ArrayBuffer(0);
  await expect(encode(input(encoding))).rejects.toThrow('no video data');
});
it.each(['start', 'add', 'finalize'])(
  'cancels after %s fails and retains the primary error',
  async (phase) => {
    const encoding = await prepared();
    const error = new Error(`${phase} failed`);
    mocks[phase].mockRejectedValueOnce(error);
    await expect(encode(input(encoding))).rejects.toBe(error);
    expect(mocks.cancel).toHaveBeenCalledOnce();
  }
);
it.each(['start', 'add', 'finalize'])(
  'cleans a failed %s probe before the next H.264 profile',
  async (phase) => {
    mocks[phase].mockRejectedValueOnce(new Error('unsupported'));
    const selected = await select({ fps: 120, format: 'auto' });
    expect(selected.options.fullCodecString).toBe('avc1.640033');
    expect(mocks.cancel).toHaveBeenCalledOnce();
    expect(tried()).toEqual(['avc', 'avc']);
  }
);
it('cancels output after rendering fails', async () => {
  const encoding = await prepared();
  const error = new Error('render failed');
  await expect(
    encode(
      input(encoding, {
        frames: {
          [Symbol.iterator]() {
            throw error;
          },
        },
      })
    )
  ).rejects.toBe(error);
  expect(mocks.cancel).toHaveBeenCalledOnce();
});
