import { expect, it } from 'vitest';
import {
  captureSize,
  recommendedDuration,
  validateCaptureSpec,
  capturePreferences,
  framesFromSeconds,
  RESOLUTIONS,
} from '../src/capture/spec.js';
import { defaultDocument } from '../src/model/document.js';
import { Artwork } from '../src/view/artwork.js';

const screen = { width: 1920, height: 1080 };
const spec = { ...screen, fps: 30, frameCount: 180, format: 'share' };
it.each(Object.keys(RESOLUTIONS))(
  'bounds %s dimensions and preserves Screen aspect',
  (resolution) => {
    const size = captureSize(resolution, { width: 4011, height: 2999 });
    expect(size.width % 2).toBe(0);
    expect(size.height % 2).toBe(0);
    expect(Math.max(size.width, size.height)).toBeLessThanOrEqual(1920);
    expect(size.width * size.height).toBeLessThanOrEqual(2073600);
    if (resolution === 'screen') expect(size.width / size.height).toBeCloseTo(4011 / 2999, 2);
  }
);
it('preserves all output sizes and default settings', () => {
  expect(RESOLUTIONS).toEqual({
    screen: null,
    landscape: [1920, 1080],
    square: [1080, 1080],
    feed: [1080, 1350],
    portrait: [1080, 1920],
  });
  expect(capturePreferences()).toEqual({
    format: 'share',
    resolution: 'screen',
    duration: 6,
    fps: 30,
  });
  expect(captureSize('screen', { width: 641, height: 481 })).toEqual({ width: 640, height: 480 });
});
it('recommends pixel-frame work without rejecting longer exports and keeps 120 FPS exclusive to Automatic', () => {
  expect(recommendedDuration(screen, 60)).toBe(30);
  expect(recommendedDuration(screen, 120)).toBe(15);
  expect(
    validateCaptureSpec({ ...spec, fps: 120, frameCount: 1920, format: 'auto' }).frameCount
  ).toBe(1920);
  expect(validateCaptureSpec({ ...spec, frameCount: 3630 }).frameCount).toBe(3630);
  expect(() => validateCaptureSpec({ ...spec, fps: 120 })).toThrow(/up to 60 FPS/);
  expect(validateCaptureSpec({ ...spec, fps: 60, frameCount: 1829 }).frameCount).toBe(1829);
});
it.each([0, NaN, 1.2, Number.MAX_SAFE_INTEGER])('rejects invalid frame count %s', (frameCount) =>
  expect(() => validateCaptureSpec({ ...spec, frameCount })).toThrow()
);
it.each([24, 30, 60, 120])(
  'round-trips 31 and 1829 frames at %i FPS through preferences',
  (fps) => {
    for (const count of [31, 1829]) {
      const { duration } = capturePreferences({ duration: count / fps, fps });
      expect(framesFromSeconds(duration, fps)).toBe(count);
    }
    expect(framesFromSeconds(0.01, fps)).toBeNaN();
  }
);
it.each([0, NaN, Infinity, -1])('rejects invalid screen width %s', (width) =>
  expect(() => captureSize('screen', { width, height: 480 })).toThrow('capture size')
);
it.each([
  { width: 641, height: 480 },
  { width: 1920, height: 1920 },
  { width: 0, height: 480 },
])('rejects invalid worker dimensions %j', (size) =>
  expect(() => validateCaptureSpec({ ...spec, ...size })).toThrow('Full HD')
);
it('rejects unknown formats, sizes and FPS', () => {
  expect(() => captureSize('4k', screen)).toThrow();
  expect(() => captureSize('toString', screen)).toThrow();
  expect(() => captureSize(['screen'], screen)).toThrow();
  expect(
    capturePreferences({ resolution: ['feed'], duration: { toString: 1 }, fps: 60 })
  ).toMatchObject({ resolution: 'screen', duration: 6, fps: 60 });
  expect(() => validateCaptureSpec({ ...spec, fps: 25 })).toThrow(/FPS/);
  expect(() => validateCaptureSpec({ ...spec, format: 'av1' })).toThrow(/format/);
});
it('creates independent full-population artworks with a fresh clock and Safe budgets', () => {
  const doc = defaultDocument();
  Object.assign(doc.parameters, { numPoints: 128, maxRings: 25, circleInterval: 0.2 });
  const create = () => new Artwork(structuredClone(doc), {}, { width: 640, height: 480, dpr: 1 });
  const a = create(),
    b = create();
  expect(a.scene.rings).toHaveLength(25);
  expect(a.scene.time).toBe(0);
  expect(a.document).not.toBe(doc);
  for (let i = 0; i < 100; i++) {
    a.advance(1 / 60);
    expect(a.scene.particleCount).toBeLessThanOrEqual(4000);
  }
  expect(b.scene.time).toBe(0);
  expect(b.document).toEqual(doc);
  expect(a.document.camera.yaw).not.toBe(b.document.camera.yaw);
  const c = create();
  for (let i = 0; i < 100; i++) c.advance(1 / 60);
  expect(c.scene.rings).toEqual(a.scene.rings);
  expect(c.document.camera).toEqual(a.document.camera);
});
