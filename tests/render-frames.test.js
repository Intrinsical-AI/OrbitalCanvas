import { afterEach, expect, it, vi } from 'vitest';
import { prepareRenderJob } from '../src/capture/render-job.js';
import { renderFrames, renderPreparedFrames } from '../src/capture/render-frames.js';
import { defaultDocument } from '../src/model/document.js';

const paint = vi.hoisted(() => vi.fn());
vi.mock('../src/view/renderer.js', () => ({
  Renderer: class {
    render = paint;
  },
}));
const job = { width: 64, height: 64, fps: 60, frameCount: 1829 };

it('rejects unknown frame options before starting a render', async () => {
  await expect(renderFrames(job, undefined, { canvas: {} }).next()).rejects.toThrow(/canvas/);
});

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

const curve = (field, interpolation, ...pairs) => ({
  field,
  interpolation,
  keys: pairs.map(([frame, value]) => ({ frame, value })),
});
async function directed(settings, options, callback) {
  canvas();
  const snapshots = [],
    emitted = [];
  for await (const frame of renderFrames(
    { ...job, frameCount: 8, ...settings },
    (frame) => {
      snapshots.push(frame.document);
      return callback?.(frame);
    },
    options
  ))
    emitted.push([frame.index, frame.time, frame.simulationTime]);
  return { snapshots, emitted };
}

it('samples curves before explicit frame accents and applies births last', async () => {
  const counts = [];
  const { snapshots } = await directed(
    {
      document: { parameters: { numPoints: 3, maxRings: 8 } },
      population: 'intro',
      births: [{ frame: 2 }],
      precision: 'continuous',
      events: [
        { frame: 2, patch: { parameters: { size: 4.09, numPoints: 4 } } },
        { at: 2 / 60, patch: { parameters: { size: 4.11 } } },
      ],
      tracks: [curve('parameters.size', 'linear', [0, 1.05], [4, 2.05])],
    },
    undefined,
    ({ points }) => {
      counts.push(points.length);
    }
  );
  expect(counts.slice(0, 4)).toEqual([3, 3, 8, 8]);
  const sizes = snapshots.map((x) => x.parameters.size);
  expect(sizes[1]).toBeCloseTo(1.3, 12);
  expect(sizes[2]).toBe(4.11);
  expect(sizes[3]).toBeCloseTo(1.8, 12);
  expect(sizes.at(-1)).toBe(2.05);
});

it('preserves independent camera axes, multi-turn yaw, accents and orbit resumption', async () => {
  const { snapshots } = await directed({
    tracks: [
      curve('camera.yaw', 'linear', [1, 0], [5, 4 * Math.PI]),
      curve('camera.pitch', 'smooth', [0, 0], [4, 1]),
      curve('camera.zoom', 'step', [0, 1], [3, 2]),
    ],
    events: [
      { frame: 3, patch: { camera: { pitch: 0.11 }, view: '2d' } },
      { frame: 4, patch: { view: '3d' } },
    ],
  });
  const cameras = snapshots.map((x) => x.camera);
  expect(cameras[1].pitch).toBe(0.15625);
  expect(cameras[2].pitch).toBe(0.5);
  expect(cameras[3].pitch).toBe(0.11);
  expect(cameras[3].zoom).toBe(2);
  expect(cameras[4].pitch).toBe(1);
  expect(cameras.slice(1, 6).map((c) => c.yaw)).toEqual([0, -Math.PI, 0, -Math.PI, 0]);
  expect(cameras[6].yaw).toBeCloseTo(0.12 / 60, 12);
});

it('holds gaps and cuts without smoothing across adjacent segments', async () => {
  const { snapshots } = await directed({
    frameCount: 64,
    tracks: [
      curve('camera.pitch', 'smooth', [56, -1], [59, 0], [63, 0]),
      curve('camera.pitch', 'smooth', [45, 0], [50, 1], [55, 0.9]),
      curve('camera.pitch', 'linear', [0, 0.8], [3, 0.5]),
    ],
  });
  const pitch = snapshots.map((x) => x.camera.pitch);
  expect(pitch[44]).toBe(0.5);
  expect(pitch.slice(45, 51)).toEqual([...pitch.slice(45, 51)].sort((a, b) => a - b));
  expect(pitch[49]).toBeCloseTo(0.896);
  expect(pitch.slice(50, 56).every((v) => v >= 0.9 && v <= 1)).toBe(true);
  expect(pitch.slice(55, 57)).toEqual([0.9, -1]);
  expect(pitch.slice(59)).toEqual([0, 0, 0, 0, 0]);
});

it('directs a free camera while honoring preroll, absolute selection and stride overrides', async () => {
  const indices = [];
  const { snapshots, emitted } = await directed(
    {
      preRollFrames: 2,
      edgeStride: 3,
      document: { rangeMode: 'experimental', camera: { mode: 'free' } },
      tracks: [
        curve('edgeStride', 'step', [-1, 4], [2, null]),
        curve('camera.roll', 'linear', [-2, 0], [2, 1]),
        curve('camera.x', 'linear', [-1, -1], [1, 1]),
        curve('camera.freeZoom', 'step', [2, 1.8]),
      ],
    },
    { range: { start: 2, end: 4 } },
    ({ index }) => {
      indices.push(index);
      if (index === 1) return { edgeStride: 2 };
    }
  );
  expect(indices).toEqual([-2, -1, 0, 1, 2, 3]);
  expect(snapshots[2].camera).toMatchObject({ roll: 0.5, x: 0 });
  expect(snapshots[4].camera.freeZoom).toBe(1.8);
  expect(paint.mock.calls.map((args) => args[6].edgeStride)).toEqual([
    3,
    4,
    4,
    2,
    undefined,
    undefined,
  ]);
  expect(emitted).toEqual([
    [2, 2 / 60, 4 / 60],
    [3, 3 / 60, 5 / 60],
  ]);
});

it('interpolates monotone uneven keys and snaps only the resulting samples in grid mode', async () => {
  const tracks = [curve('parameters.size', 'smooth', [0, 1.05], [2, 2.05], [7, 3.05])];
  const { snapshots } = await directed({ tracks, precision: 'continuous' });
  const values = snapshots.map((x) => x.parameters.size);
  const slope = 21 / (12 / 0.5 + 9 / 0.2);
  expect(values[1]).toBeCloseTo(1.55 - 0.25 * slope, 12);
  expect(values).toEqual([...values].sort((a, b) => a - b));
  const grid = await directed({ tracks });
  expect(grid.snapshots.map((x) => x.parameters.size)).toEqual(
    values.map((v) => Math.round(v * 2) / 2)
  );
});

it('replays a prepared schedule without changing its initial document', async () => {
  canvas();
  const prepared = prepareRenderJob({
    ...job,
    frameCount: 2,
    events: [{ frame: 1, patch: { parameters: { speed: 2 } } }],
  });
  const initial = structuredClone(prepared.job);
  for (let run = 0; run < 2; run++) {
    const speeds = [];
    for await (const frame of renderPreparedFrames(prepared, ({ document }) => {
      speeds.push(document.parameters.speed);
    })) {
      expect(frame.index).toBeLessThan(2);
    }
    expect(speeds).toEqual([0.5, 2]);
    expect(prepared.job).toEqual(initial);
  }
});
