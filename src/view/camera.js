import { wrapYaw } from '../model/document.js';

const FOCAL_LENGTH = 1400 / 380;
export const orbitPatch = (pose, dx, dy) => ({
  yaw: pose.yaw + dx * 0.005,
  pitch: pose.pitch + dy * 0.005,
});
export const zoomPatch = (pose, factor) => ({ zoom: pose.zoom / factor });

/** The camera shares the document's live pose; only projection caches are local. */
export class Camera {
  constructor(pose) {
    this.pose = pose;
    this.focalLength = FOCAL_LENGTH;
    this.cache = { yaw: NaN, pitch: NaN };
  }
  get distance() {
    return FOCAL_LENGTH / this.pose.zoom;
  }
  advance(dt, orbiting) {
    if (orbiting) this.pose.yaw = wrapYaw(this.pose.yaw + dt * 0.12);
  }
  toCameraSpace(p, out) {
    const { yaw, pitch } = this.pose;
    const c = this.cache;
    if (c.yaw !== yaw || c.pitch !== pitch) {
      Object.assign(c, {
        yaw,
        pitch,
        yc: Math.cos(yaw),
        ys: Math.sin(yaw),
        pc: Math.cos(pitch),
        ps: Math.sin(pitch),
      });
    }
    const x = p.x * c.yc + p.y * c.ys;
    const y = -p.x * c.ys + p.y * c.yc;
    out.x = x;
    out.y = y * c.pc + p.z * c.ps;
    out.z = -y * c.ps + p.z * c.pc;
    return out;
  }
}
