import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { encode, selectCodec, selectEncoding } from '../src/ui/webcodecs-export.js';

const mocks = vi.hoisted(() => ({
  start: vi.fn(),
  add: vi.fn(),
  finalize: vi.fn(),
  cancel: vi.fn(),
}));
const packets = vi.hoisted(() => ({ notify: null, emit: true }));
const codecMocks = vi.hoisted(() => ({ accept: vi.fn(), sources: [], tracks: [] }));

vi.mock('mediabunny', () => ({
  BufferTarget: class {
    buffer = new Uint8Array([1]).buffer;
  },
  CanvasSource: class {
    constructor(canvas, options) {
      this.canvas = canvas;
      this.options = options;
      packets.notify = options.onEncodedPacket;
      codecMocks.sources.push(this);
    }
    async add(...args) {
      if (!codecMocks.accept(this.options.codec, this.options.fullCodecString))
        throw new Error('Unsupported encoder');
      await mocks.add(...args);
      if (packets.emit) this.options.onEncodedPacket({ data: new Uint8Array([1]) });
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
      codecMocks.tracks.push({ source, metadata });
    }
  },
  Mp4OutputFormat: class {
    mimeType = 'video/mp4';
  },
  WebMOutputFormat: class {
    mimeType = 'video/webm';
  },
}));

describe('WebCodecs export', () => {
  beforeEach(() => {
    for (const fn of Object.values(mocks)) fn.mockReset().mockResolvedValue(undefined);
    codecMocks.accept.mockReset().mockReturnValue(true);
    codecMocks.sources.length = codecMocks.tracks.length = 0;
    packets.emit = true;
    vi.stubGlobal('VideoEncoder', class {});
  });
  afterEach(() => vi.unstubAllGlobals());

  function options(overrides = {}) {
    return {
      canvas: { width: 1920, height: 1080 },
      codec: 'vp9',
      fps: 30,
      duration: 2,
      renderFrame: vi.fn(),
      onProgress: vi.fn(),
      ...overrides,
    };
  }
  const triedCodecs = () => codecMocks.sources.map((source) => source.options.codec);
  const acceptOnly = (codec) =>
    codecMocks.accept.mockImplementation((candidate) => candidate === codec);

  it('defaults to H.264 MP4 without falling through to another codec', async () => {
    codecMocks.accept.mockReturnValue(false);
    expect(await selectCodec(options().canvas)).toBeNull();
    // Main, High and Constrained Baseline, but never another codec.
    expect(triedCodecs()).toEqual(['avc', 'avc', 'avc']);
    expect(mocks.cancel).toHaveBeenCalledTimes(3);
  });

  it('keeps codec fallthrough available only in automatic mode', async () => {
    acceptOnly('av1');
    expect(await selectCodec(options().canvas, { fps: 60, format: 'auto' })).toBe('av1');
    expect(triedCodecs()).toEqual(['avc', 'avc', 'avc', 'av1']);
    expect(mocks.cancel).toHaveBeenCalledTimes(3);
  });

  it('falls through unsupported MP4 configurations to automatic WebM', async () => {
    acceptOnly('vp9');
    expect(await selectCodec(options().canvas, { format: 'auto' })).toBe('vp9');
    expect(triedCodecs()).toEqual(['avc', 'avc', 'avc', 'av1', 'vp9']);
    expect(codecMocks.sources.at(-1).options).toMatchObject({
      bitrate: 3_600_000,
      alpha: 'discard',
    });
    expect(mocks.cancel).toHaveBeenCalledTimes(4);
  });

  it('returns no codec when neither MP4 nor WebM can be encoded', async () => {
    codecMocks.accept.mockReturnValue(false);
    expect(await selectCodec(options().canvas, { format: 'auto' })).toBeNull();
    expect(triedCodecs()).toEqual(['avc', 'avc', 'avc', 'av1', 'vp9', 'vp8']);
    expect(mocks.cancel).toHaveBeenCalledTimes(6);
  });

  describe('H.264 profile fallback', () => {
    const triedStrings = () => codecMocks.sources.map((source) => source.options.fullCodecString);
    const acceptProfile = (prefix) =>
      codecMocks.accept.mockImplementation(
        (codec, string) => codec === 'avc' && string.startsWith(prefix)
      );

    it('falls back to Constrained Baseline when only OpenH264-style encoders exist', async () => {
      acceptProfile('avc1.42e0');
      expect(await selectEncoding(options().canvas)).toEqual({
        codec: 'avc',
        profile: 'baseline',
      });
      expect(triedStrings()).toEqual(['avc1.4d0028', 'avc1.640028', 'avc1.42e028']);
      // selectCodec keeps its string contract.
      codecMocks.sources.length = 0;
      expect(await selectCodec(options().canvas)).toBe('avc');
    });

    it('reports why each rejected H.264 profile failed', async () => {
      codecMocks.accept.mockReturnValue(false);
      const onProbeFailure = vi.fn();
      expect(await selectEncoding(options().canvas, { onProbeFailure })).toBeNull();
      expect(onProbeFailure.mock.calls.map(([failure]) => failure)).toEqual(
        ['avc1.4d0028', 'avc1.640028', 'avc1.42e028'].map((codecString) => ({
          codec: 'avc',
          codecString,
          reason: 'Unsupported encoder',
        }))
      );
    });

    it('reports a probe that finalized without output', async () => {
      packets.emit = false;
      const onProbeFailure = vi.fn();
      await selectEncoding(options().canvas, { format: 'auto', onProbeFailure });
      expect(onProbeFailure).toHaveBeenLastCalledWith({
        codec: 'vp8',
        codecString: 'vp8',
        reason: 'The encoder produced no output for a test frame.',
      });
    });

    it('prefers Main and stops probing once it works', async () => {
      expect(await selectEncoding(options().canvas)).toEqual({ codec: 'avc', profile: 'main' });
      expect(triedStrings()).toEqual(['avc1.4d0028']);
    });

    it('tries every H.264 profile before automatic mode leaves MP4 · H.264', async () => {
      acceptOnly('av1');
      expect(await selectEncoding(options().canvas, { format: 'auto' })).toEqual({
        codec: 'av1',
      });
      expect(triedCodecs()).toEqual(['avc', 'avc', 'avc', 'av1']);
    });

    it('encodes with the profile the probe selected', async () => {
      await encode(options({ codec: 'avc', profile: 'baseline', fps: 60, duration: 1 / 60 }));
      expect(codecMocks.sources.at(-1).options.fullCodecString).toBe('avc1.42e02a');
    });

    it('rejects an unknown H.264 profile', async () => {
      await expect(encode(options({ codec: 'avc', profile: 'extended' }))).rejects.toThrow(
        'profile'
      );
    });
  });

  it('places a key frame every two seconds for every codec', async () => {
    for (const codec of ['avc', 'av1', 'vp9', 'vp8']) {
      await encode(options({ codec, duration: 1 / 30 }));
      expect(codecMocks.sources.at(-1).options.keyFrameInterval).toBe(2);
    }
  });

  it('returns no codec without WebCodecs', async () => {
    vi.stubGlobal('VideoEncoder', undefined);
    expect(await selectCodec(options().canvas)).toBeNull();
    expect(codecMocks.sources).toHaveLength(0);
  });

  it.each([
    ['avc', 24, 'avc1.4d0028', 4_800_000],
    ['avc', 30, 'avc1.4d0028', 6_000_000],
    ['avc', 60, 'avc1.4d002a', 12_000_000],
    ['avc', 120, 'avc1.4d0033', 24_000_000],
    ['av1', 24, 'av01.0.08M.08', 1_920_000],
    ['av1', 30, 'av01.0.08M.08', 2_400_000],
    ['av1', 60, 'av01.0.09M.08', 4_800_000],
    ['av1', 120, 'av01.0.12M.08', 9_600_000],
  ])(
    'probes and encodes 1080p %s at %i FPS with the same policy',
    async (codec, fps, fullCodecString, bitrate) => {
      acceptOnly(codec);
      const input = options({ codec, fps, duration: 1 / fps });
      expect(await selectCodec(input.canvas, { fps, format: 'auto' })).toBe(codec);
      const probe = codecMocks.sources.at(-1);
      const result = await encode(input);
      const output = codecMocks.sources.at(-1);
      for (const source of [probe, output]) {
        expect(source.canvas).toBe(input.canvas);
        expect(source.options).toEqual({
          codec,
          fullCodecString,
          bitrate,
          alpha: 'discard',
          keyFrameInterval: 2,
          onEncodedPacket: expect.any(Function),
        });
        expect(codecMocks.tracks.find((track) => track.source === source).metadata).toEqual({
          frameRate: fps,
        });
      }
      expect(result.extension).toBe('mp4');
      expect(result.mimeType).toBe('video/mp4');
    }
  );

  it.each([
    ['avc', 'avc1.4d002a'],
    ['av1', 'av01.0.09M.08'],
  ])('uses the same throughput level for portrait 1080p60 %s', async (codec, fullCodecString) => {
    acceptOnly(codec);
    const canvas = { width: 1080, height: 1920 };
    expect(await selectCodec(canvas, { fps: 60, format: 'auto' })).toBe(codec);
    await encode(options({ canvas, codec, fps: 60, duration: 1 / 60 }));
    expect(codecMocks.sources.at(-1).options.fullCodecString).toBe(fullCodecString);
  });

  it.each([
    [30, 'avc1.4d001e'],
    [60, 'avc1.4d001f'],
    [120, 'avc1.4d0020'],
  ])('uses a lower H.264 level for 640×480 at %i FPS', async (fps, fullCodecString) => {
    await selectCodec({ width: 640, height: 480 }, { fps });
    expect(codecMocks.sources.at(-1).options.fullCodecString).toBe(fullCodecString);
  });

  it.each([
    [640, 480, 30, 'av01.0.04M.08'],
    [1280, 720, 30, 'av01.0.05M.08'],
    [1280, 720, 60, 'av01.0.08M.08'],
  ])('scales AV1 levels for %i×%i at %i FPS', async (width, height, fps, fullCodecString) => {
    acceptOnly('av1');
    expect(await selectCodec({ width, height }, { fps, format: 'auto' })).toBe('av1');
    expect(codecMocks.sources.at(-1).options.fullCodecString).toBe(fullCodecString);
  });

  it('accounts for the H.264 per-dimension macroblock constraint', async () => {
    await selectCodec({ width: 1920, height: 80 });
    expect(codecMocks.sources.at(-1).options.fullCodecString).toBe('avc1.4d001f');
  });

  it.each([
    { width: 1922, height: 1080 },
    { width: 1920, height: 1920 },
    { width: 0, height: 1080 },
  ])('rejects dimensions outside the capture policy before probing or encoding', async (canvas) => {
    await expect(selectCodec(canvas)).rejects.toThrow('Full HD');
    await expect(encode(options({ canvas }))).rejects.toThrow('Full HD');
    expect(codecMocks.sources).toHaveLength(0);
  });

  it('rejects unsupported FPS and unknown output modes', async () => {
    await expect(selectCodec(options().canvas, { fps: 121 })).rejects.toThrow('FPS');
    await expect(selectCodec(options().canvas, { format: 'other' })).rejects.toThrow('format');
    expect(codecMocks.sources).toHaveLength(0);
  });

  it('advances and timestamps exactly duration × fps frames', async () => {
    const input = options();
    const result = await encode(input);
    expect(input.renderFrame).toHaveBeenCalledTimes(60);
    expect(input.renderFrame).toHaveBeenNthCalledWith(1, 0);
    expect(input.renderFrame).toHaveBeenLastCalledWith(1 / 30);
    expect(mocks.add).toHaveBeenNthCalledWith(1, 0, 1 / 30);
    expect(mocks.add).toHaveBeenLastCalledWith(59 / 30, 1 / 30);
    expect(input.onProgress).toHaveBeenLastCalledWith(1);
    expect(mocks.finalize).toHaveBeenCalledOnce();
    expect(mocks.cancel).not.toHaveBeenCalled();
    expect(result.buffer.byteLength).toBeGreaterThan(0);
    expect(result.frames).toBe(60);
  });

  it('bounds the encoded payload while frames are being written', async () => {
    mocks.add.mockImplementation(async () => packets.notify({ data: new Uint8Array(6) }));
    await expect(encode(options({ payloadLimit: 10 }))).rejects.toThrow('60 MiB limit');
    expect(mocks.add).toHaveBeenCalledTimes(2);
    expect(mocks.finalize).not.toHaveBeenCalled();
    expect(mocks.cancel).toHaveBeenCalledOnce();
  });

  it('rejects payload overflow emitted during the final encoder flush', async () => {
    mocks.finalize.mockImplementation(async () => packets.notify({ data: new Uint8Array(11) }));
    await expect(encode(options({ fps: 1, duration: 1, payloadLimit: 10 }))).rejects.toThrow(
      '60 MiB limit'
    );
    expect(mocks.cancel).toHaveBeenCalledOnce();
  });

  it.each(['start', 'add', 'finalize'])(
    'requests output cancellation after %s fails',
    async (phase) => {
      const error = new Error(`${phase} failed`);
      mocks[phase].mockRejectedValueOnce(error);
      await expect(encode(options())).rejects.toBe(error);
      expect(mocks.cancel).toHaveBeenCalledOnce();
    }
  );

  it('reports finalization separately from submitted frames', async () => {
    const onPhase = vi.fn();
    await encode(options({ onPhase }));
    expect(onPhase).toHaveBeenCalledWith('finalizing');
  });

  it.each(['start', 'add', 'finalize'])(
    'closes a failed probe after %s and tries the next candidate',
    async (phase) => {
      mocks[phase].mockRejectedValueOnce(new Error('Requested capture is unsupported'));
      // The next candidate after H.264 Main is H.264 High, before any other codec.
      expect(await selectEncoding(options().canvas, { fps: 120, format: 'auto' })).toEqual({
        codec: 'avc',
        profile: 'high',
      });
      expect(mocks.cancel).toHaveBeenCalledOnce();
      expect(triedCodecs()).toEqual(['avc', 'avc']);
      expect(mocks.add).toHaveBeenLastCalledWith(0, 1 / 120);
    }
  );

  it('rejects a finalized probe that emitted no packets', async () => {
    packets.emit = false;
    expect(await selectCodec(options().canvas)).toBeNull();
    // One finalized, packet-less probe per H.264 profile.
    expect(mocks.finalize).toHaveBeenCalledTimes(3);
  });

  it('probes VP9 and VP8 with an actual frame and flush at the requested FPS', async () => {
    acceptOnly('vp8');
    expect(await selectCodec(options().canvas, { fps: 120, format: 'auto' })).toBe('vp8');
    expect(mocks.add).toHaveBeenCalledWith(0, 1 / 120);
    expect(mocks.finalize).toHaveBeenCalledOnce();
  });

  it('cancels output after a rendering error', async () => {
    const error = new Error('render failed');
    await expect(
      encode(
        options({
          renderFrame: () => {
            throw error;
          },
        })
      )
    ).rejects.toBe(error);
    expect(mocks.cancel).toHaveBeenCalledOnce();
  });
});
