import { describe, expect, it } from 'vitest';
import { orbitPoint } from '../src/core/geometry/euclidean.js';
import { createRing } from '../src/core/ring.js';

function pointOnRing(ring, index, count) {
  return orbitPoint(ring, index, count, { x: 0, y: 0, z: 0 });
}

/**
 * @param {object} [overrides]
 * @returns {import('../src/core/ring.js').Ring}
 */
function ring(overrides = {}) {
  const value = { ...createRing({ seq: 0, radius: 100, planeAngle: 0 }), ...overrides };
  value.planeCos = Math.cos(value.angle);
  value.planeSin = Math.sin(value.angle);
  value.phaseCos = Math.cos(value.phase);
  value.phaseSin = Math.sin(value.phase);
  return value;
}

/** Closed-form reference: rotateX(angle), then rotateZ(angle), evaluated directly. */
function reference(r, index, count) {
  const theta = (2 * Math.PI * index) / count + r.phase;
  const localX = r.radius * Math.cos(theta);
  const localY = r.radius * Math.sin(theta);
  const tiltedY = localY * Math.cos(r.angle);
  return {
    x: localX * Math.cos(r.angle) - tiltedY * Math.sin(r.angle),
    y: localX * Math.sin(r.angle) + tiltedY * Math.cos(r.angle),
    z: localY * Math.sin(r.angle),
  };
}

describe('orbitPoint', () => {
  it('matches the closed-form rotation for arbitrary rings, phases and counts', () => {
    let seed = 7;
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 10 - 5;
    for (const count of [3, 7, 72, 240, 7]) {
      for (let trial = 0; trial < 20; trial++) {
        const r = ring({
          radius: 50 + Math.abs(rand()) * 100,
          angle: rand(),
          phase: rand() * 40,
        });
        for (let i = 0; i < count; i += Math.max(1, count >> 3)) {
          const got = pointOnRing(r, i, count);
          const want = reference(r, i, count);
          expect(got.x).toBeCloseTo(want.x, 9);
          expect(got.y).toBeCloseTo(want.y, 9);
          expect(got.z).toBeCloseTo(want.z, 9);
        }
      }
    }
  });

  it('places every particle at exactly the ring radius, whatever the orientation', () => {
    for (const angle of [0, 0.3, 1.1, Math.PI / 2, 2.9]) {
      const r = ring({ radius: 137, angle });
      for (let i = 0; i < 12; i++) {
        const { x, y, z } = pointOnRing(r, i, 12);
        expect(Math.hypot(x, y, z)).toBeCloseTo(137, 9);
      }
    }
  });

  it('keeps an untilted ring in the XY plane', () => {
    const r = ring({ angle: 0 });
    for (let i = 0; i < 16; i++) {
      expect(pointOnRing(r, i, 16).z).toBeCloseTo(0, 12);
    }
  });

  it('puts a quarter-turn orientation into the YZ plane', () => {
    // X sends local +Y to +Z, then Z sends local +X to +Y.
    const r = ring({ angle: Math.PI / 2 });
    for (let i = 0; i < 16; i++) {
      expect(pointOnRing(r, i, 16).x).toBeCloseTo(0, 12);
    }
  });

  it('a tilted ring genuinely leaves the XY plane', () => {
    const r = ring({ angle: 0.6 });
    const zs = Array.from({ length: 24 }, (_, i) => pointOnRing(r, i, 24).z);
    expect(Math.max(...zs.map(Math.abs))).toBeGreaterThan(1);
  });

  it('distributes particles evenly around the circle', () => {
    const r = ring({ angle: 0, radius: 10 });
    const first = pointOnRing(r, 0, 4);
    const quarter = pointOnRing(r, 1, 4);
    expect(first.x).toBeCloseTo(10, 9);
    expect(first.y).toBeCloseTo(0, 9);
    expect(quarter.x).toBeCloseTo(0, 9);
    expect(quarter.y).toBeCloseTo(10, 9);
  });

  it('advances every particle by the ring phase', () => {
    const base = ring({ angle: 0, radius: 10, phase: 0 });
    const turned = ring({ angle: 0, radius: 10, phase: Math.PI / 2 });
    const a = pointOnRing(base, 0, 4);
    const b = pointOnRing(turned, 0, 4);
    expect(b.x).toBeCloseTo(pointOnRing(base, 1, 4).x, 9);
    expect(b.y).toBeCloseTo(pointOnRing(base, 1, 4).y, 9);
    expect(a.x).not.toBeCloseTo(b.x, 3);
  });

  it('applies the Z rotation after X, retaining the oriented ring normal', () => {
    const angle = 0.8;
    const r = ring({ angle, radius: 1 });
    const a = pointOnRing(r, 0, 4);
    const b = pointOnRing(r, 1, 4);
    const normal = {
      x: a.y * b.z - a.z * b.y,
      y: a.z * b.x - a.x * b.z,
      z: a.x * b.y - a.y * b.x,
    };
    expect(normal.x).toBeCloseTo(Math.sin(angle) ** 2, 12);
    expect(normal.y).toBeCloseTo(-Math.sin(angle) * Math.cos(angle), 12);
    expect(normal.z).toBeCloseTo(Math.cos(angle), 12);
  });

  it('can write a point into a reusable output object', () => {
    const r = ring({ radius: 73, angle: Math.PI / 2, phase: 0 });
    const out = { x: 0, y: 0, z: 0 };
    expect(orbitPoint(r, 1, 4, out)).toBe(out);
    expect(out.x).toBeCloseTo(0, 10);
    expect(out.y).toBeCloseTo(0, 10);
    expect(out.z).toBeCloseTo(73, 10);
  });
});
