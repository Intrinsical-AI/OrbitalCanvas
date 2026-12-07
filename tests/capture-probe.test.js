import { afterEach, describe, expect, it, vi } from 'vitest';
import { selectEncoding } from '../src/capture/encoder.js';

// The actual CanvasSource, output and WebM muxer exercise configuration and cleanup.
// Only the browser's native canvas, frame and encoder resources are replaced.
function nativeResources(phase) {
  const frames = [],
    encoders = [];
  class Canvas {
    width = 640;
    height = 480;
  }
  class Frame {
    constructor(source, init) {
      this.codedWidth = this.displayWidth = source.width ?? source.codedWidth;
      this.codedHeight = this.displayHeight = source.height ?? source.codedHeight;
      this.format = 'RGBX';
      this.colorSpace = {};
      Object.assign(this, init);
      this.close = vi.fn();
      frames.push(this);
    }
  }
  class Chunk {
    type = 'key';
    byteLength = 1;
    timestamp = 0;
    duration = Math.round(1e6 / 60);
    copyTo(buffer) {
      buffer[0] = 1;
    }
  }
  class Encoder {
    static isConfigSupported = vi.fn(async (config) => ({
      supported: config.codec.startsWith('vp09') && phase !== 'unsupported',
    }));
    constructor(callbacks) {
      encoders.push(this);
      this.callbacks = callbacks;
      this.state = 'unconfigured';
      this.encodeQueueSize = 0;
      this.configure = vi.fn((config) => {
        if (phase === 'configure') throw new Error('configure failed');
        this.config = config;
        this.state = 'configured';
      });
      this.encode = vi.fn(() => {
        if (phase === 'encode') throw new Error('encode failed');
        if (phase !== 'empty')
          this.callbacks.output(new Chunk(), {
            decoderConfig: { codec: this.config.codec, codedWidth: 640, codedHeight: 480 },
          });
      });
      this.flush = vi.fn(async () => {
        if (phase === 'flush') throw new Error('flush failed');
      });
      this.close = vi.fn(() => {
        this.state = 'closed';
      });
    }
  }
  vi.stubGlobal('OffscreenCanvas', Canvas);
  vi.stubGlobal('VideoFrame', Frame);
  vi.stubGlobal('VideoEncoder', Encoder);
  vi.stubGlobal('EncodedVideoChunk', Chunk);
  return { canvas: new Canvas(), frames, encoders, isConfigSupported: Encoder.isConfigSupported };
}

afterEach(() => vi.unstubAllGlobals());

describe('real capture capability path', () => {
  it.each(['success', 'unsupported', 'configure', 'encode', 'flush', 'empty'])(
    'uses exact FPS and releases native resources after %s',
    async (phase) => {
      const { canvas, frames, encoders, isConfigSupported } = nativeResources(phase);
      const encoding = await selectEncoding(canvas, { fps: 60, format: 'auto' });
      expect(encoding?.codec ?? null).toBe(phase === 'success' ? 'vp9' : null);
      expect(isConfigSupported).toHaveBeenCalled();
      for (const [config] of isConfigSupported.mock.calls) {
        expect(config).toMatchObject({ width: 640, height: 480, framerate: 60, alpha: 'discard' });
      }
      expect(encoders).toHaveLength(phase === 'unsupported' ? 0 : 1);
      for (const encoder of encoders) {
        expect(encoder.configure).toHaveBeenCalledWith(
          expect.objectContaining({
            width: 640,
            height: 480,
            framerate: 60,
            bitrate: 1_066_667,
            alpha: 'discard',
          })
        );
        expect(encoder.close).toHaveBeenCalledOnce();
        expect(encoder.state).toBe('closed');
      }
      expect(frames.length).toBeGreaterThan(0);
      for (const frame of frames) expect(frame.close).toHaveBeenCalledOnce();
    }
  );
});
