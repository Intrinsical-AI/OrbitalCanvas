import { describe, expect, it, vi } from 'vitest';
import { defaultDocument, validateDocument } from '../src/model/document.js';
import { Scene, PARTICLE_BUDGET } from '../src/core/scene.js';

function make(parameters = {}, mode = 'safe') {
  const doc = validateDocument({ ...defaultDocument(), rangeMode: mode, parameters });
  return new Scene(doc.parameters, mode);
}
function change(scene, parameters, mode = scene.rangeMode) {
  const normalized = validateDocument({
    ...defaultDocument(),
    rangeMode: mode,
    parameters: { ...scene.parameters, ...parameters },
  }).parameters;
  const keys = new Set(
    Object.keys(normalized).filter((k) => normalized[k] !== scene.parameters[k])
  );
  Object.assign(scene.parameters, normalized);
  scene.update(keys, mode);
}
function run(scene, seconds, step = 1 / 60) {
  const n = Math.floor(seconds / step + 1e-10);
  for (let i = 0; i < n; i++) scene.advance(step);
  const remainder = seconds - n * step;
  if (remainder > 1e-12) scene.advance(remainder);
}
const live = (s) => s.rings.filter((r) => r.lifecycle !== 'leaving');
const positions = (s) => {
  const values = [];
  s.forEachParticle((p) => values.push({ ...p }));
  return values;
};

it('initializes complete generative and static populations, and can restart the introduction', () => {
  const dynamic = make({ maxRings: 8, numPoints: 24 });
  expect(dynamic.rings).toHaveLength(8);
  expect(dynamic.particleCount).toBe(192);
  expect(dynamic.rings.every((r) => r.opacity === 1 && r.lifecycle === 'steady')).toBe(true);
  dynamic.restart('intro');
  expect(dynamic.rings).toHaveLength(1);
  expect(dynamic.time).toBe(0);
  const fixed = make({ spawnMode: 'static', ringCount: 4, innerRatio: 0.1 });
  expect(fixed.rings.map((r) => r.radius)).toEqual([1, 0.7, 0.4, expect.closeTo(0.1, 12)]);
  run(fixed, 3);
  expect(fixed.rings).toHaveLength(4);
  expect(make({ spawnMode: 'static', ringCount: 1 }).rings[0].radius).toBe(1);
});

it('changes speed without teleportation and integrates opposite phases continuously', () => {
  const s = make({ spawnMode: 'static', ringCount: 3, speed: 1 });
  run(s, 0.5);
  const before = positions(s);
  const phases = s.rings.map((r) => r.phase);
  change(s, { speed: 2 });
  expect(positions(s)).toEqual(before);
  run(s, 0.5);
  s.rings.forEach((r, i) => expect(r.phase).toBeCloseTo(phases[i] + r.direction, 12));
  expect(s.time).toBeCloseTo(1, 12);
});

it.each(['static', 'generative'])(
  'preserves ring identity, phase, time and opacity on geometry edits in %s',
  (spawnMode) => {
    const s = make({ spawnMode, ringCount: 4, maxRings: 4 });
    run(s, 0.95);
    const rings = [...s.rings],
      phases = rings.map((r) => r.phase),
      opacity = rings.map((r) => r.opacity),
      before = positions(s),
      time = s.time;
    change(s, {
      planeAngle: (60 * Math.PI) / 180,
      innerRatio: 0.4,
      ringSpacing: 0.12,
      numPoints: 36,
    });
    expect(s.rings).toEqual(rings);
    s.rings.forEach((r, i) => expect(r).toBe(rings[i]));
    expect(s.rings.map((r) => r.phase)).toEqual(phases);
    expect(s.rings.map((r) => r.opacity)).toEqual(opacity);
    expect(s.time).toBe(time);
    expect(positions(s)).not.toEqual(before);
  }
);

it('does no geometry work for unchanged or cosmetic values, and rebuilds only structural population edits', () => {
  const s = make({ spawnMode: 'static', ringCount: 3 });
  run(s, 0.2);
  const time = s.time;
  const sin = vi.spyOn(Math, 'sin'),
    cos = vi.spyOn(Math, 'cos');
  try {
    change(s, { size: 5, color: '#abcdef' });
    change(s, { ringCount: 3 });
    expect(sin).not.toHaveBeenCalled();
    expect(cos).not.toHaveBeenCalled();
  } finally {
    sin.mockRestore();
    cos.mockRestore();
  }
  expect(s.time).toBe(time);
  change(s, { ringCount: 9, numPoints: 32 });
  expect(s.rings).toHaveLength(9);
  expect(s.time).toBe(0);
  expect(s.particleCount).toBe(288);
  change(s, { spawnMode: 'generative', maxRings: 5 });
  expect(s.rings).toHaveLength(5);
});

it('has one bounded time contract and ignores a zero delta', () => {
  const s = make();
  const before = positions(s);
  s.advance(0);
  expect(s.time).toBe(0);
  expect(positions(s)).toEqual(before);
  for (const dt of [-1, NaN, Infinity, 0.10001, 120])
    expect(() => s.advance(dt)).toThrow(RangeError);
});

describe('chronological population and fades', () => {
  it.each([0.2, 0.3, 0.5, 0.8, 1])(
    'agrees at and around exact %s second spawn boundaries across FPS',
    (interval) => {
      for (const t of [
        interval - 0.001,
        interval,
        interval + 0.001,
        interval * 5,
        interval * 5 + 0.123,
      ]) {
        const expected = make({ circleInterval: interval, maxRings: 4, numPoints: 6, speed: 1.3 });
        run(expected, t, 1 / 1000);
        for (const fps of [24, 30, 60, 120]) {
          const actual = make({ circleInterval: interval, maxRings: 4, numPoints: 6, speed: 1.3 });
          run(actual, t, 1 / fps);
          expect(actual.seq).toBe(expected.seq);
          expect(actual.rings.map((r) => [r.seq, r.lifecycle])).toEqual(
            expected.rings.map((r) => [r.seq, r.lifecycle])
          );
          actual.rings.forEach((r, i) => {
            expect(r.phase).toBeCloseTo(expected.rings[i].phase, 8);
            expect(r.opacity).toBeCloseTo(expected.rings[i].opacity, 8);
          });
        }
      }
    }
  );
  it('fades new rings in and outgoing rings out, removing them at the deadline', () => {
    const s = make({ circleInterval: 0.8, maxRings: 4 });
    run(s, 0.8);
    const outgoing = s.rings[0],
      incoming = s.rings.at(-1);
    expect(outgoing.lifecycle).toBe('leaving');
    expect(incoming.opacity).toBeCloseTo(0, 9);
    run(s, 0.4);
    expect(outgoing.opacity).toBeCloseTo(0.6, 9);
    expect(incoming.opacity).toBeCloseTo(0.4, 9);
    run(s, 0.6);
    expect(s.rings).not.toContain(outgoing);
    expect(incoming.opacity).toBe(1);
  });
  it('never brightens an outgoing ring even if evicted before reaching full opacity', () => {
    const s = make({ circleInterval: 0.2, maxRings: 1 });
    run(s, 0.4, 0.1);
    const r = s.rings.find((r) => r.seq === 1);
    expect(r.lifecycle).toBe('leaving');
    expect(r.opacity).toBeCloseTo(0.2, 9);
    let previous = r.opacity;
    for (let i = 0; i < 10; i++) {
      s.advance(0.1);
      expect(r.opacity).toBeLessThanOrEqual(previous);
      previous = r.opacity;
    }
    expect(s.rings).not.toContain(r);
  });
  it('reanchors the deadline on interval changes instead of generating accumulated debt', () => {
    const s = make({ circleInterval: 6 });
    run(s, 5);
    const seq = s.seq;
    change(s, { circleInterval: 0.2 });
    run(s, 0.19);
    expect(s.seq).toBe(seq);
    run(s, 0.01);
    expect(s.seq).toBe(seq + 1);
    expect(live(s)).toHaveLength(12);
  });
  it('keeps periodic deadlines on their grid across a long fixed-step render', () => {
    const s = make({ circleInterval: 0.3, maxRings: 1, numPoints: 3, fadeDuration: 0 });
    const fps = 30;
    const births = 14000;
    for (let frame = 1; frame <= births * 9; frame++) s.advance(frame / fps - s.time);
    expect(s.seq).toBe(births);
    expect(s.nextSpawnAt).toBe((births + 1) * 0.3);
  });
  it('evicts the oldest live rings, wraps radial slots, and preserves contiguous identities', () => {
    const s = make({ circleInterval: 0.2, ringSpacing: 0.25, innerRatio: 0.5, maxRings: 4 });
    run(s, 2);
    change(s, { maxRings: 2 });
    expect(live(s).map((r) => r.seq)).toEqual([s.seq - 1, s.seq]);
    run(s, 3);
    expect(live(s)).toHaveLength(2);
    expect(s.rings.map((r) => r.seq)).toEqual(
      Array.from({ length: s.rings.length }, (_, i) => s.rings[0].seq + i)
    );
    for (const r of s.rings) {
      expect(r.radius).toBeGreaterThanOrEqual(0.5);
      expect(r.radius).toBeLessThanOrEqual(1);
    }
  });
});

it.each([1 / 24, 1 / 30, 1 / 60, 1 / 120, 0.1])(
  'keeps Safe under budget including fades at delta %s',
  (dt) => {
    const s = make({ numPoints: 128, maxRings: 25, circleInterval: 0.2 });
    let peak = 0;
    for (let t = 0; t < 12; t += dt) {
      s.advance(dt);
      peak = Math.max(peak, s.particleCount);
    }
    expect(peak).toBeGreaterThan(25 * 128);
    expect(peak).toBeLessThanOrEqual(PARTICLE_BUDGET);
  }
);
it('preserves the Experimental population until switching to Safe, then trims immediately', () => {
  const s = make({ numPoints: 240, maxRings: 48, circleInterval: 0.2 }, 'experimental');
  run(s, 3);
  expect(s.particleCount).toBeGreaterThan(4000);
  const time = s.time;
  change(s, {}, 'safe');
  expect(s.particleCount).toBeLessThanOrEqual(4000);
  expect(s.time).toBe(time);
  expect(
    make({ spawnMode: 'static', ringCount: 48, numPoints: 240 }, 'experimental').particleCount
  ).toBe(48 * 240);
});

it('freezes each fade duration and starts an interrupted exit from actual opacity', () => {
  const s = make({ circleInterval: 0.2, maxRings: 1, fadeDuration: 1.2 });
  s.restart('intro');
  run(s, 0.3);
  const appearing = s.rings.at(-1);
  expect(appearing.opacity).toBeCloseTo(1 / 12, 12);
  change(s, { fadeDuration: 0.4 });
  run(s, 0.15);
  expect(appearing.lifecycle).toBe('leaving');
  expect(appearing.opacity).toBeCloseTo(0.875 / 6, 12);
});
it('removes outgoing rings immediately at a zero-duration birth', () => {
  const s = make({ maxRings: 1, fadeDuration: 0 });
  s.spawn();
  expect(s.rings).toHaveLength(1);
  expect(s.rings[0]).toMatchObject({ seq: 1, opacity: 1, lifecycle: 'steady' });
});
