import { describe, expect, it } from 'vitest';
import { Camera, flyPatch, freeCameraPatch, orbitPatch, zoomPatch } from '../src/view/camera.js';
import { defaultDocument, validateDocument } from '../src/model/document.js';
import { createProjector } from '../src/view/projectors.js';

const validPose = (camera) => validateDocument({ ...defaultDocument(), camera }).camera;
const makeCamera = (pose) => new Camera(validPose(pose));
const move = (camera, patch) => Object.assign(camera.pose, validPose({ ...camera.pose, ...patch }));

const vec3 = (x, y, z) => ({ x: x / 400, y: y / 400, z: z / 400 });

const VIEWPORT = { width: 800, height: 600 };

/**
 * @param {ReturnType<import('../src/view/projectors.js').createProjector>} projector
 * @param {import('../src/core/geometry/euclidean.js').Vec3} p
 */
function project(projector, p) {
  return projector.project(p, {});
}

describe('TopOrthoProjector — the 2D view', () => {
  const make = () => {
    const p = createProjector('2d', makeCamera());
    p.configure(VIEWPORT);
    return p;
  };

  it('drops z entirely: points differing only in depth land on the same pixel', () => {
    // This is the defining property of "looking straight down the Z axis".
    const projector = make();
    const near = project(projector, vec3(120, -80, -350));
    const far = project(projector, vec3(120, -80, 900));
    expect(near.sx).toBe(far.sx);
    expect(near.sy).toBe(far.sy);
  });

  it('is strictly flat: uniform scale, zero depth, no sorting', () => {
    const projector = make();
    expect(projector.usesDepthCue).toBe(false);
    for (const z of [-500, 0, 500]) {
      const out = project(projector, vec3(50, 50, z));
      expect(out.scale).toBe(1);
      expect(out.depth).toBe(0);
    }
  });

  it('puts the origin at the centre of the viewport', () => {
    const out = project(make(), vec3(0, 0, 0));
    expect(out.sx).toBeCloseTo(400, 9);
    expect(out.sy).toBeCloseTo(300, 9);
  });

  it('flips Y, because world Y points up and canvas Y points down', () => {
    const projector = make();
    const up = project(projector, vec3(0, 100, 0));
    const down = project(projector, vec3(0, -100, 0));
    expect(up.sy).toBeLessThan(300);
    expect(down.sy).toBeGreaterThan(300);
  });

  it('fits the scene inside the shortest viewport axis', () => {
    const projector = make();
    const edge = project(projector, vec3(400, 0, 0));
    expect(edge.sx - 400).toBeLessThan(VIEWPORT.height / 2);
    expect(edge.sx).toBeGreaterThan(400);
  });

  it('is linear in x and y', () => {
    const projector = make();
    const one = project(projector, vec3(100, 0, 0));
    const two = project(projector, vec3(200, 0, 0));
    expect(two.sx - 400).toBeCloseTo(2 * (one.sx - 400), 9);
  });

  it('ignores camera state completely', () => {
    const camera = makeCamera();
    const projector = createProjector('2d', camera);
    projector.configure(VIEWPORT);
    const before = project(projector, vec3(90, 40, 30));
    move(camera, orbitPatch(camera.pose, 400, 200));
    move(camera, zoomPatch(camera.pose, 2));
    const after = project(projector, vec3(90, 40, 30));
    expect(after.sx).toBe(before.sx);
    expect(after.sy).toBe(before.sy);
  });
});

describe('PerspectiveProjector — the 3D view', () => {
  const make = (camera = makeCamera({ yaw: 0, pitch: 0, zoom: 1 })) => {
    const p = createProjector('3d', camera);
    p.configure(VIEWPORT);
    return p;
  };

  it('does not drop z: depth changes the projected position', () => {
    const projector = make();
    const near = project(projector, vec3(120, -80, 300));
    const far = project(projector, vec3(120, -80, -300));
    expect(near.sx).not.toBeCloseTo(far.sx, 3);
    expect(near.depth).not.toBe(far.depth);
  });

  it('uses a depth cue and reports a perspective scale', () => {
    const projector = make();
    expect(projector.usesDepthCue).toBe(true);
    const near = project(projector, vec3(0, 100, 400));
    const far = project(projector, vec3(0, 100, -400));
    expect(near.scale).toBeGreaterThan(far.scale);
  });

  it('grows monotonically as a point approaches the eye', () => {
    const projector = make();
    let previous = 0;
    for (const z of [-600, -300, 0, 300, 600]) {
      const out = project(projector, vec3(0, 50, z));
      expect(out.scale).toBeGreaterThan(previous);
      previous = out.scale;
    }
  });

  it('zooms the entire focal plane in and out, including particle size', () => {
    const camera = makeCamera({ yaw: 0, pitch: 0, zoom: 1 });
    const projector = make(camera);
    const point = vec3(200, 100, 0);
    const initial = project(projector, point);
    move(camera, zoomPatch(camera.pose, 2));
    const farther = project(projector, point);
    expect(farther.sx - 400).toBeCloseTo((initial.sx - 400) / 2, 10);
    expect(farther.sy - 300).toBeCloseTo((initial.sy - 300) / 2, 10);
    expect(farther.scale).toBeCloseTo(initial.scale / 2, 10);
    move(camera, zoomPatch(camera.pose, 0.25));
    const closer = project(projector, point);
    expect(closer.sx - 400).toBeCloseTo((initial.sx - 400) * 2, 10);
    expect(closer.scale).toBeCloseTo(initial.scale * 2, 10);
  });

  it('keeps the origin centred regardless of camera orientation', () => {
    for (const camera of [
      makeCamera({ yaw: 0, pitch: 0 }),
      makeCamera({ yaw: 1.2, pitch: -0.4 }),
    ]) {
      const out = project(make(camera), vec3(0, 0, 0));
      expect(out.sx).toBeCloseTo(400, 9);
      expect(out.sy).toBeCloseTo(300, 9);
    }
  });

  it('keeps the entire valid unit sphere in front of the camera at maximum zoom', () => {
    const projector = make(makeCamera({ yaw: 0, pitch: 0, zoom: 3 }));
    for (const z of [-400, -200, 0, 200, 400]) {
      const out = project(projector, vec3(0, 0, z));
      expect(Number.isFinite(out.scale)).toBe(true);
      expect(out.scale).toBeGreaterThan(0);
    }
  });

  it('agrees with the 2D view when the camera looks straight down the Z axis', () => {
    // pitch = 0 means the camera sits on +Z looking at the origin, so a point on the
    // XY plane must project to the same place both ways up to the perspective scale.
    const camera = makeCamera({ yaw: 0, pitch: 0, zoom: 1 });
    const perspective = make(camera);
    const ortho = createProjector('2d', camera);
    ortho.configure(VIEWPORT);

    const p = vec3(150, -90, 0);
    const a = project(perspective, p);
    const b = project(ortho, p);
    expect(Math.sign(a.sx - 400)).toBe(Math.sign(b.sx - 400));
    expect(Math.sign(a.sy - 300)).toBe(Math.sign(b.sy - 300));
    expect(a.scale).toBeCloseTo(1, 9);
  });
});

describe('Camera', () => {
  it('clamps pitch short of the poles', () => {
    const camera = makeCamera({ pitch: 0 });
    move(camera, orbitPatch(camera.pose, 0, 100000));
    expect(camera.pose.pitch).toBeLessThan(Math.PI / 2);
    move(camera, orbitPatch(camera.pose, 0, -1000000));
    expect(camera.pose.pitch).toBeGreaterThan(-Math.PI / 2);
  });

  it('clamps zoom to a sane range', () => {
    const camera = makeCamera();
    for (let i = 0; i < 200; i++) move(camera, zoomPatch(camera.pose, 0.5));
    expect(camera.distance).toBeGreaterThanOrEqual(1400 / 380 / 3);
    for (let i = 0; i < 200; i++) move(camera, zoomPatch(camera.pose, 2));
    expect(camera.distance).toBeLessThanOrEqual(1400 / 380 / 0.25);
  });

  it('only auto-orbits when asked', () => {
    const camera = makeCamera({ yaw: 0 });
    camera.advance(1, false);
    expect(camera.pose.yaw).toBe(0);
    camera.advance(1, true);
    expect(camera.pose.yaw).toBeCloseTo(0.12, 12);
  });

  it('writes camera-space coordinates into a reusable output object', () => {
    const camera = new Camera({ yaw: Math.PI / 2, pitch: Math.PI / 2, zoom: 1, autoOrbit: false });
    const out = { x: 0, y: 0, z: 0 };
    const point = vec3(40, -20, 90);
    expect(camera.toCameraSpace(point, out)).toBe(out);
    expect(out.x).toBeCloseTo(-20 / 400, 10);
    expect(out.y).toBeCloseTo(90 / 400, 10);
    expect(out.z).toBeCloseTo(40 / 400, 10);
  });
});

describe('Free camera', () => {
  const withCamera = (camera) =>
    new Camera(
      validateDocument({ ...defaultDocument(), rangeMode: 'experimental', camera }).camera
    );

  it('matches the orbital projection on entry and suspends the orbital clock', () => {
    for (const pose of [
      { yaw: 0.8, pitch: 0.6, zoom: 2.45 },
      { yaw: -1.7, pitch: -(89 * Math.PI) / 180, zoom: 0.25 },
    ]) {
      const camera = withCamera(pose);
      const projector = createProjector('3d', camera);
      projector.configure(VIEWPORT);
      const point = vec3(70, 120, -40);
      const orbit = project(projector, point);
      Object.assign(camera.pose, freeCameraPatch(camera.pose));
      const flying = project(projector, point);
      for (const key of ['sx', 'sy', 'depth', 'scale'])
        expect(flying[key]).toBeCloseTo(orbit[key], 10);
      camera.advance(1, true);
      expect(camera.pose.yaw).toBe(pose.yaw);
    }
  });

  it('moves along its own axes and zooms without translating', () => {
    const pose = withCamera({
      mode: 'free',
      x: 0,
      y: 0,
      z: 1,
      freeYaw: Math.PI / 2,
      freePitch: 0,
      roll: 0,
    }).pose;
    const advance = flyPatch(pose, 0, 0, 1);
    expect(advance.x).toBeCloseTo(-1);
    expect(advance.y).toBeCloseTo(0);
    expect(advance.z).toBeCloseTo(1);
    expect(zoomPatch(pose, 0.5)).toEqual({ freeZoom: 2 });
    expect(orbitPatch(pose, 100, -100)).toEqual({ freeYaw: Math.PI / 2 - 0.5, freePitch: 0.5 });
  });

  it('clips a segment at the near plane before dividing by perspective depth', () => {
    const camera = withCamera({
      mode: 'free',
      x: 0,
      y: 0,
      z: 0,
      freeYaw: 0,
      freePitch: 0,
      roll: 0,
    });
    const projector = createProjector('3d', camera);
    projector.configure(VIEWPORT);
    const front = project(projector, { x: 0, y: 0, z: -0.15 });
    const back = project(projector, { x: 0.1, y: 0, z: 0.05 });
    const atPlane = project(projector, { x: 0.05, y: 0, z: -0.05 });
    expect(front.visible).toBe(true);
    expect(back.visible).toBe(false);
    expect(projector.canConnect(front, back)).toBe(true);
    expect(projector.canConnect(back, back)).toBe(false);
    const path = [];
    projector.traceSegment(
      { moveTo: (...xy) => path.push(xy), lineTo: (...xy) => path.push(xy) },
      front,
      back
    );
    expect(path[0]).toEqual([front.sx, front.sy]);
    expect(path[1][0]).toBeCloseTo(atPlane.sx, 10);
    expect(path[1][1]).toBeCloseTo(atPlane.sy, 10);
  });
});
