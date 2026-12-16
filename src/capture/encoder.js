import { BufferTarget, CanvasSource, Mp4OutputFormat, Output, WebMOutputFormat } from 'mediabunny';
import { FILE_LIMIT, PAYLOAD_LIMIT } from './spec.js';
import { normalizeAvcDescription } from './avc.js';

/**
 * WebCodecs export, isolated in its own module.
 *
 * The imports above are static so the bundler can tree-shake Mediabunny down to the muxers
 * actually used; the capture worker reaches this module through a dynamic import, which keeps
 * the whole encoder out of the initial page load. Destructuring a dynamic namespace import
 * directly would defeat tree-shaking and pull in every demuxer too.
 */

/** Codecs tried in order of preference. */
const CODEC_PREFERENCE = ['avc', 'av1', 'vp9', 'vp8'];
const REFERENCE_PIXELS = 1920 * 1080;
const BITRATE_FACTOR = { avc: 1, av1: 0.4, vp9: 0.6, vp8: 1.2 };
/**
 * Seconds between key frames. Social platforms recommend about two seconds; it also keeps
 * seeking and thumbnail extraction quick in messaging apps.
 */
const KEY_FRAME_INTERVAL = 2;

/**
 * H.264 profiles tried in order, as `profile_idc` + constraint flags of the codec string.
 *
 * Main is the historical default. Software encoders on Linux (OpenH264 in Firefox and
 * Chromium) only offer Constrained Baseline, and refusing it made "MP4 · H.264 for sharing"
 * fail there and Automatic fall back to AV1, which WhatsApp and Instagram cannot ingest.
 * Every profile here plays on the phones those apps target. Baseline and Main share the
 * Annex A bitrate limits below; High's are higher, so the Main table is conservative for it.
 */
const AVC_PROFILES = { main: '4d00', high: '6400', baseline: '42e0' };
const AVC_PROFILE_ORDER = ['main', 'high', 'baseline'];

// H.264 Annex A: frame size, macroblocks per second and Main-profile bitrate.
const AVC_LEVELS = [
  { level: '1e', maxFrame: 1620, maxRate: 40500, maxBitrate: 10_000_000 },
  { level: '1f', maxFrame: 3600, maxRate: 108000, maxBitrate: 14_000_000 },
  { level: '20', maxFrame: 5120, maxRate: 216000, maxBitrate: 20_000_000 },
  { level: '28', maxFrame: 8192, maxRate: 245760, maxBitrate: 20_000_000 },
  { level: '2a', maxFrame: 8704, maxRate: 522240, maxBitrate: 50_000_000 },
  { level: '33', maxFrame: 36864, maxRate: 983040, maxBitrate: 240_000_000 },
];

// AV1 Annex A: picture size, dimensions, display rate and Main-tier bitrate.
// FPS must participate in level selection: 1080p60 exceeds level 4.0's display rate.
const AV1_LEVELS = [
  {
    level: '04',
    maxFrame: 665856,
    maxWidth: 4352,
    maxHeight: 2448,
    maxRate: 19_975_680,
    maxBitrate: 6_000_000,
  },
  {
    level: '05',
    maxFrame: 1065024,
    maxWidth: 5504,
    maxHeight: 3096,
    maxRate: 31_950_720,
    maxBitrate: 10_000_000,
  },
  {
    level: '08',
    maxFrame: 2359296,
    maxWidth: 6144,
    maxHeight: 3456,
    maxRate: 70_778_880,
    maxBitrate: 12_000_000,
  },
  {
    level: '09',
    maxFrame: 2359296,
    maxWidth: 6144,
    maxHeight: 3456,
    maxRate: 141_557_760,
    maxBitrate: 20_000_000,
  },
  {
    level: '12',
    maxFrame: 8912896,
    maxWidth: 8192,
    maxHeight: 4352,
    maxRate: 267_386_880,
    maxBitrate: 30_000_000,
  },
];

/** Build one encoding policy for capability checks and the actual encoder. */
function encodingOptions(canvas, codec, fps, profile = 'main') {
  const { width, height } = canvas;

  const pixels = width * height;
  const bitrate = Math.max(
    1,
    Math.round(6_000_000 * (pixels / REFERENCE_PIXELS) * (fps / 30) * BITRATE_FACTOR[codec])
  );
  let fullCodecString;
  if (codec === 'avc') {
    const columns = Math.ceil(width / 16);
    const rows = Math.ceil(height / 16);
    const macroblocks = columns * rows;
    const level = AVC_LEVELS.find(
      (entry) =>
        macroblocks <= entry.maxFrame &&
        macroblocks * fps <= entry.maxRate &&
        columns ** 2 <= entry.maxFrame * 8 &&
        rows ** 2 <= entry.maxFrame * 8 &&
        bitrate <= entry.maxBitrate
    );
    if (!level) throw new RangeError('Capture exceeds the supported H.264 levels.');
    fullCodecString = `avc1.${AVC_PROFILES[profile]}${level.level}`;
  } else if (codec === 'av1') {
    const level = AV1_LEVELS.find(
      (entry) =>
        pixels <= entry.maxFrame &&
        width <= entry.maxWidth &&
        height <= entry.maxHeight &&
        pixels * fps <= entry.maxRate &&
        bitrate <= entry.maxBitrate
    );
    if (!level) throw new RangeError('Capture exceeds the supported AV1 levels.');
    fullCodecString = `av01.0.${level.level}M.08`;
  }
  return {
    bitrate,
    alpha: 'discard',
    keyFrameInterval: KEY_FRAME_INTERVAL,
    ...(fullCodecString ? { fullCodecString } : {}),
  };
}

/** Container to use per codec. */
const CONTAINER = {
  avc: { format: () => new Mp4OutputFormat(), extension: 'mp4' },
  av1: { format: () => new Mp4OutputFormat(), extension: 'mp4' },
  vp9: { format: () => new WebMOutputFormat(), extension: 'webm' },
  vp8: { format: () => new WebMOutputFormat(), extension: 'webm' },
};

/** Select using the same real-frame pipeline and exact encoder options as the export. */
export async function selectEncoding(canvas, { fps, format, container }, onProbeFailure) {
  const candidates = format === 'share' ? ['avc'] : CODEC_PREFERENCE;
  for (const codec of candidates) {
    if (container && CONTAINER[codec].extension !== container) continue;
    for (const profile of codec === 'avc' ? AVC_PROFILE_ORDER : [undefined]) {
      const encoding = { codec, options: encodingOptions(canvas, codec, fps, profile) };
      const reason = await probeFrame(canvas, encoding, fps);
      if (reason === null) return encoding;
      onProbeFailure?.({ codec, codecString: encoding.options.fullCodecString ?? codec, reason });
    }
  }
  return null;
}

function createOutput(canvas, { codec, options }, onEncodedPacket) {
  const target = new BufferTarget();
  const output = new Output({ format: CONTAINER[codec].format(), target });
  const job = { output, target, source: null, metadataError: null };
  job.source = new CanvasSource(canvas, {
    codec,
    ...options,
    onEncodedPacket(packet, metadata) {
      const config = metadata?.decoderConfig;
      if (codec === 'avc' && config?.description !== undefined) {
        try {
          // Mediabunny passes this metadata to the muxer after the callback returns.
          const fixed = normalizeAvcDescription(config.description);
          if (fixed !== config.description) config.description = fixed;
        } catch (error) {
          // The native encoder callback runs outside the add/finalize promise.
          job.metadataError ??= error;
        }
      }
      onEncodedPacket(packet);
    },
  });
  return job;
}

async function cancelOutput(output) {
  try {
    await output?.cancel();
  } catch (error) {
    console.error('Capture cleanup failed', error);
  }
}

/**
 * Probe the exact track FPS through the same source/configuration as the final export.
 *
 * @returns {Promise<string|null>} Null on success, otherwise why the probe failed.
 */
async function probeFrame(canvas, encoding, fps) {
  let job;
  let packets = 0;
  try {
    job = createOutput(canvas, encoding, () => {
      packets++;
    });
    const { output, source } = job;
    output.addVideoTrack(source, { frameRate: fps });
    await output.start();
    await source.add(0, 1 / fps);
    if (job.metadataError) throw job.metadataError;
    await output.finalize();
    if (job.metadataError) throw job.metadataError;
    return packets > 0 ? null : 'The encoder produced no output for a test frame.';
  } catch (error) {
    await cancelOutput(job?.output);
    return String(
      job?.metadataError?.message || error?.message || error || 'Unknown encoder error.'
    );
  }
}

/**
 * @typedef {{
 *   onProgress?: (progress: number) => void,
 *   onPhase?: (phase: 'probing' | 'encoding' | 'finalizing') => void
 * }} VideoCallbacks
 */

/**
 * The producer retains the current canvas until the encoder finishes reading it.
 * @param {VideoCallbacks & {
 *   canvas: HTMLCanvasElement | OffscreenCanvas,
 *   encoding: NonNullable<Awaited<ReturnType<typeof selectEncoding>>>,
 *   fps: number,
 *   frameCount: number,
 *   frames: AsyncIterable<{index: number, time: number}>
 * }} request
 */
export async function encode({
  canvas,
  encoding,
  fps,
  frameCount,
  frames,
  onProgress = () => {},
  onPhase = () => {},
}) {
  let payloadBytes = 0;
  let sizeError = null;
  const job = createOutput(canvas, encoding, (packet) => {
    payloadBytes += packet.data.byteLength;
    if (payloadBytes > PAYLOAD_LIMIT)
      sizeError = new Error(
        'Capture exceeded the 60 MiB limit. Reduce duration, FPS or resolution.'
      );
  });
  const { output, target, source } = job;
  const dt = 1 / fps;
  try {
    output.addVideoTrack(source, { frameRate: fps });
    await output.start();
    let count = 0;
    for await (const { index, time } of frames) {
      if (index !== count || count >= frameCount)
        throw new Error('The rendered frames do not match the capture specification.');
      // Awaiting provides backpressure from the encoder and writer.
      await source.add(time, dt);
      if (job.metadataError) throw job.metadataError;
      if (sizeError) throw sizeError;
      onProgress(++count / frameCount);
    }
    if (count !== frameCount) throw new Error('The rendered frame count is incomplete.');
    onPhase('finalizing');
    await output.finalize();
    if (job.metadataError) throw job.metadataError;
    if (sizeError) throw sizeError;
  } catch (error) {
    await cancelOutput(output);
    throw job.metadataError ?? error;
  }
  if (!target.buffer?.byteLength) throw new Error('Capture produced no video data.');
  if (target.buffer.byteLength > FILE_LIMIT)
    throw new Error('Capture exceeded the 64 MiB file limit.');
  return {
    buffer: target.buffer,
    mimeType: output.format.mimeType,
    extension: CONTAINER[encoding.codec].extension,
  };
}
