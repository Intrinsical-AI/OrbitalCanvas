import { describe, expect, it } from 'vitest';
import { DEFAULTS } from '../src/core/config.js';
import { Scene } from '../src/core/scene.js';

/**
 * @param {Scene} scene
 * @param {number} seconds
 */
function run(scene, seconds) {
  const dt = 1 / 60;
  for (let t = 0; t < seconds; t += dt) scene.step(dt);
}

describe('static spawner', () => {
  it('builds exactly ringCount rings and never changes them', () => {
    const scene = new Scene({ spawnMode: 'static', ringCount: 6 });
    expect(scene.rings).toHaveLength(6);
    run(scene, 120);
    expect(scene.rings).toHaveLength(6);
  });

  it('spreads radii evenly across the full range', () => {
    const config = { ...DEFAULTS, spawnMode: 'static', ringCount: 5, innerRatio: 0.1 };
    const radii = new Scene(config).rings.map((r) => r.radius);
    expect(radii[0]).toBeCloseTo(1, 9);
    expect(radii.at(-1)).toBeCloseTo(0.1, 9);
    const gaps = radii.slice(1).map((r, i) => radii[i] - r);
    for (const gap of gaps) expect(gap).toBeCloseTo(gaps[0], 9);
  });

  it('handles a single ring without dividing by zero', () => {
    const config = { ...DEFAULTS, spawnMode: 'static', ringCount: 1, innerRatio: 0.1 };
    const rings = new Scene(config).rings;
    expect(rings).toHaveLength(1);
    expect(rings[0].radius).toBe(1);
  });

  it('is fully deterministic', () => {
    const config = { ...DEFAULTS, spawnMode: 'static', ringCount: 8 };
    expect(new Scene(config).rings).toEqual(new Scene(config).rings);
  });

  it('accumulates tilt across the set', () => {
    const config = { ...DEFAULTS, spawnMode: 'static', ringCount: 4, planeAngle: 0.2 };
    const tilts = new Scene(config).rings.map((r) => r.angle);
    expect(tilts).toEqual([0, 0.2, 0.4, 0.6000000000000001]);
  });
});

describe('generative spawner', () => {
  it('spawns a ring on every interval', () => {
    const scene = new Scene({
      spawnMode: 'generative',
      circleInterval: 1,
      maxRings: 40,
      fadeDuration: 0.5,
    });
    scene.restart('intro');
    expect(scene.rings).toHaveLength(1);
    run(scene, 3.1);
    expect(scene.rings.length).toBeGreaterThanOrEqual(4);
  });

  it('never exceeds the ring budget over a long run', () => {
    const scene = new Scene({
      spawnMode: 'generative',
      circleInterval: 0.25,
      maxRings: 5,
      fadeDuration: 0.2,
    });

    let peakLive = 0;
    for (let t = 0; t < 200; t += 1 / 60) {
      scene.step(1 / 60);
      const live = scene.rings.filter((r) => !r.fading).length;
      peakLive = Math.max(peakLive, live);
    }
    expect(peakLive).toBeLessThanOrEqual(5);
  });

  it('evicts the oldest ring first', () => {
    const scene = new Scene({
      spawnMode: 'generative',
      circleInterval: 0.1,
      maxRings: 3,
      fadeDuration: 5,
    });
    run(scene, 1);

    const fading = scene.rings.filter((r) => r.fading).map((r) => r.seq);
    const live = scene.rings.filter((r) => !r.fading).map((r) => r.seq);
    expect(fading.length).toBeGreaterThan(0);
    expect(Math.max(...fading)).toBeLessThan(Math.min(...live));
  });

  it('removes rings once they have fully faded', () => {
    const scene = new Scene({
      spawnMode: 'generative',
      circleInterval: 0.2,
      maxRings: 2,
      fadeDuration: 0.3,
    });
    run(scene, 20);
    expect(scene.rings.length).toBeLessThanOrEqual(2 + 2);
    for (const ring of scene.rings) expect(ring.opacity).toBeGreaterThan(0);
  });

  it('wraps the radius back to the outside instead of stalling', () => {
    // The original stopped spawning once the radius ran out; the endless inward spiral
    // is preserved by restarting from initialRadius.
    const scene = new Scene({
      spawnMode: 'generative',
      circleInterval: 0.05,
      ringSpacing: 0.25,
      innerRatio: 0.1,
      maxRings: 30,
      fadeDuration: 0.1,
    });
    run(scene, 10);
    const radii = scene.rings.map((r) => r.radius);
    expect(Math.max(...radii)).toBeGreaterThan(0.5);
    expect(scene.rings.length).toBeGreaterThan(1);
  });

  it('does not accumulate unbounded spawn debt after a long frame', () => {
    const scene = new Scene({
      spawnMode: 'generative',
      circleInterval: 0.05,
      maxRings: 4,
      fadeDuration: 0.1,
    });
    // Even when a caller supplies a huge delta, the spawn policy drops excess debt.
    scene.step(600);
    expect(scene.rings.filter((r) => !r.fading).length).toBeLessThanOrEqual(4);
  });

  it('alternates ring direction as the sequence grows', () => {
    const scene = new Scene({
      spawnMode: 'generative',
      circleInterval: 0.1,
      maxRings: 20,
      fadeDuration: 0.1,
    });
    run(scene, 1);
    for (const ring of scene.rings) {
      expect(ring.direction).toBe(ring.seq % 2 === 0 ? 1 : -1);
    }
  });
});

describe('generative ring envelope', () => {
  const config = {
    spawnMode: 'generative',
    circleInterval: 0.37,
    maxRings: 4,
    fadeDuration: 0.5,
    numPoints: 6,
    speed: 1.3,
  };

  it('fades a spawned ring in over fadeDuration instead of popping', () => {
    const scene = new Scene(config);
    const initial = scene.rings.map((ring) => ring.seq);
    expect(scene.rings.every((ring) => ring.opacity === 1 && !ring.appearing)).toBe(true);

    scene.step(0.37 + 0.1);
    const spawned = scene.rings.find((ring) => !initial.includes(ring.seq));
    expect(spawned.appearing).toBe(true);
    // Spawned 0.1 s before the end of the step: 0.1 / 0.5 of the way in.
    expect(spawned.opacity).toBeCloseTo(0.2, 9);

    scene.step(0.4);
    expect(spawned.appearing).toBe(false);
    expect(spawned.opacity).toBe(1);
  });

  it('crossfades: the evicted ring fades out exactly as its replacement fades in', () => {
    const scene = new Scene(config);
    scene.step(0.37 + 0.15);
    const appearing = scene.rings.find((ring) => ring.appearing);
    const fading = scene.rings.find((ring) => ring.fading);
    expect(appearing.opacity + fading.opacity).toBeCloseTo(1, 9);
  });

  it('never raises the opacity of a ring evicted while still appearing', () => {
    const scene = new Scene({ ...config, maxRings: 1, circleInterval: 0.1, fadeDuration: 1 });
    scene.step(0.1);
    const ring = scene.rings.at(-1);
    const levels = [];
    for (let i = 0; i < 40; i++) {
      scene.step(1 / 30);
      if (!scene.rings.includes(ring)) break;
      levels.push(ring.opacity);
    }
    const peak = levels.indexOf(Math.max(...levels));
    for (let i = peak + 1; i < levels.length; i++) {
      expect(levels[i]).toBeLessThanOrEqual(levels[i - 1]);
    }
  });

  it.each([24, 30, 60, 120])('reaches the same ring state at %i FPS as at 1000 FPS', (fps) => {
    const snapshot = (scene) =>
      scene.rings.map((ring) => [ring.seq, ring.phase, ring.opacity, ring.fading]);
    const reference = new Scene(config);
    const sample = new Scene(config);
    // 3 s is a whole number of frames at every rate; no spawn lands on a frame edge.
    for (let i = 0; i < 3000; i++) reference.step(1 / 1000);
    for (let i = 0; i < 3 * fps; i++) sample.step(1 / fps);

    const expected = snapshot(reference);
    const actual = snapshot(sample);
    expect(actual.map(([seq, , , fading]) => [seq, fading])).toEqual(
      expected.map(([seq, , , fading]) => [seq, fading])
    );
    actual.forEach(([, phase, opacity], index) => {
      expect(phase).toBeCloseTo(expected[index][1], 9);
      expect(opacity).toBeCloseTo(expected[index][2], 9);
    });
  });
});
