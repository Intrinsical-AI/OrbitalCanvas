import { afterEach, expect, it, vi } from 'vitest';
import { renderFrames } from '../src/capture/render-frames.js';
import { defaultDocument } from '../src/model/document.js';

const paint = vi.hoisted(() => vi.fn());
vi.mock('../src/view/renderer.js', () => ({
  Renderer: class {
    render = paint;
  },
}));
const job = { width: 64, height: 64, fps: 60, frameCount: 1829 };

function canvas() {
  vi.stubGlobal(
    'OffscreenCanvas',
    class {
      constructor(width, height) {
        Object.assign(this, { width, height });
      }
      getContext() {
        return { canvas: this };
      }
    }
  );
}
afterEach(() => {
  vi.unstubAllGlobals();
  paint.mockClear();
});

it('draws the pre-roll and yields exactly 1829 visible frames with stable canvas identity', async () => {
  canvas();
  const preRollFrames = 7;
  const directed = vi.fn();
  let count = 0;
  let previous;
  for await (const frame of renderFrames({ ...job, preRollFrames }, directed)) {
    expect(frame.index).toBe(count++);
    expect(frame.time).toBe(frame.index / 60);
    expect(frame.simulationTime).toBe((frame.index + preRollFrames) / 60);
    if (previous) expect(frame.canvases).toBe(previous);
    previous = frame.canvases;
  }
  expect(count).toBe(1829);
  expect(paint).toHaveBeenCalledTimes(count + preRollFrames);
  expect(directed.mock.calls[0][0].index).toBe(-7);
  expect(paint.mock.calls[0].slice(4, 6)).toEqual([0, true]);
  expect(paint.mock.calls[preRollFrames].slice(4, 6)).toEqual([1 / 60, false]);
});

it('schedules 64 musical intervals without rounding or extra births in silent gaps', async () => {
  canvas();
  const document = defaultDocument();
  Object.assign(document.parameters, { numPoints: 3, maxRings: 2, fadeDuration: 0 });
  const births = Array.from({ length: 64 }, (_, i) => ((i + 1) * 10) / 21).filter(
    (_, i) => i < 10 || i > 50
  );
  const events = [
    { at: births[0], patch: { parameters: { circleInterval: 0.2, speed: 1 } } },
    { at: births[0], patch: { parameters: { speed: 2 } } },
  ];
  let count = 0;
  for await (const frame of renderFrames(
    {
      ...job,
      frameCount: 1830,
      document,
      population: 'intro',
      events,
      births,
    },
    (frame) => {
      const scheduled = births.filter((t) => t <= frame.time);
      const latest = frame.points.at(-1);
      expect(latest.id).toBe(scheduled.length + ':2');
      if (scheduled.length) expect(frame.document.parameters.speed).toBe(2);
    }
  ))
    count = frame.index + 1;
  expect(count).toBe(1830);
});

it('integrates to an event at a fractional frame before applying the new speed', async () => {
  canvas();
  const document = defaultDocument();
  Object.assign(document.parameters, { numPoints: 3, speed: 0, ringCount: 1, spawnMode: 'static' });
  const events = [{ at: 1 / 120, patch: { parameters: { speed: 2 } } }];
  for await (const frame of renderFrames(
    { ...job, frameCount: 2, document, events },
    ({ index, points }) => {
      if (index === 0) expect(points[0]).toMatchObject({ x: 1, y: 0, z: 0 });
      else expect(Math.hypot(points[0].y, points[0].z)).toBeCloseTo(Math.sin(1 / 60), 10);
    }
  )) {
    expect(frame.index).toBeLessThan(2);
  }
});

it('rejects events that restart a scene or fall outside the job', async () => {
  canvas();
  for (const events of [
    [{ at: 0, patch: { parameters: { spawnMode: 'static' } } }],
    [{ at: -1, patch: { parameters: { speed: 2 } } }],
  ]) {
    await expect(renderFrames({ ...job, events }).next()).rejects.toThrow(/event/i);
  }
});

it('does not pull an event just after a frame into that frame', async () => {
  canvas();
  const speeds = [];
  const frames = renderFrames(
    {
      ...job,
      frameCount: 3,
      events: [{ at: 1 / 60 + 1e-10, patch: { parameters: { speed: 2 } } }],
    },
    ({ document }) => {
      speeds.push(document.parameters.speed);
    }
  );
  for await (const frame of frames) expect(frame.index).toBeLessThan(3);
  expect(speeds).toEqual([0.5, 0.5, 2]);
});

it('validates future edits before painting and detaches the schedule from the caller', async () => {
  canvas();
  const events = [{ at: 1 / 60, patch: { parameters: { shape: 'typo' } } }];
  await expect(renderFrames({ ...job, events }).next()).rejects.toThrow(/Event 0: .*shape/);
  expect(paint).not.toHaveBeenCalled();
  events[0].patch.parameters.shape = 'square';
  const frames = renderFrames({ ...job, events, frameCount: 2 });
  await frames.next();
  events[0].patch.parameters.shape = 'triangle';
  await frames.next();
  expect(paint.mock.lastCall[2].shape).toBe('square');
});

it('lets direction reorder a single detached list of native points per sample', async () => {
  canvas();
  const document = { parameters: { numPoints: 3, spawnMode: 'static', ringCount: 1 } };
  const samples = [];
  const frames = renderFrames({ ...job, document, frameCount: 3 }, (sample) => {
    samples.push(sample);
    if (sample.index === 0) {
      sample.points.reverse();
      sample.document.parameters.numPoints = 7;
      return { points: sample.points };
    }
  });
  for await (const frame of frames) expect(frame.index).toBeLessThan(3);
  expect(paint.mock.calls[0][6].points).toBe(samples[0].points);
  expect(samples[0].points.map((point) => point.id)).toEqual(['0:2', '0:1', '0:0']);
  expect(samples[2].document.parameters.numPoints).toBe(3);
  expect(() => samples[1].points).toThrow(/during/);
});

it.each([null, 'false', { edges: 'false' }, { edgeStirde: 1 }])(
  'reports invalid drawing options %j with the affected frame',
  async (options) => {
    canvas();
    const frames = renderFrames({ ...job, preRollFrames: 2 }, () => options);
    await expect(frames.next()).rejects.toThrow(/Frame -2/);
    expect(paint).not.toHaveBeenCalled();
  }
);
