import { wrapYaw } from '../model/document.js';

const FOCAL_LENGTH = 1400 / 380;

export function orbitPatch(pose, dx, dy) {
  return pose.mode === 'free'
    ? { freeYaw: pose.freeYaw - dx * 0.005, freePitch: pose.freePitch - dy * 0.005 }
    : { yaw: pose.yaw + dx * 0.005, pitch: pose.pitch + dy * 0.005 };
}

export function zoomPatch(pose, factor) {
  return pose.mode === 'free' ? { freeZoom: pose.freeZoom / factor } : { zoom: pose.zoom / factor };
}

// Rows of the world-to-camera rotation. Positive camera Z points toward the eye.
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

function orbitBasis(yaw, pitch) {
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  return [
    [cy, sy, 0],
    [-sy * cp, cy * cp, sp],
    [sy * sp, -cy * sp, cp],
  ];
}

function freeBasis(yaw, pitch, roll) {
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const cr = Math.cos(roll);
  const sr = Math.sin(roll);
  return [
    [cy * cr + sy * sp * sr, cp * sr, -sy * cr + cy * sp * sr],
    [sy * sp * cr - cy * sr, cp * cr, cy * sp * cr + sy * sr],
    [sy * cp, -sp, cy * cp],
  ];
}

/** Start flying with the same eye position, orientation and focal length. */
export function freeCameraPatch(pose) {
  const [right, , back] = orbitBasis(pose.yaw, pose.pitch);
  const distance = FOCAL_LENGTH / pose.zoom;
  const freeYaw = Math.atan2(back[0], back[2]);
  const freePitch = Math.asin(-back[1]);
  const [unrolledRight, unrolledUp] = freeBasis(freeYaw, freePitch, 0);
  return {
    mode: 'free',
    x: back[0] * distance,
    y: back[1] * distance,
    z: back[2] * distance,
    freeYaw,
    freePitch,
    roll: Math.atan2(dot(right, unrolledUp), dot(right, unrolledRight)),
    freeZoom: 1,
  };
}

/** Move in the camera's right, up and forward directions. */
export function flyPatch(pose, dx, dy, dz) {
  const [right, up, back] = freeBasis(pose.freeYaw, pose.freePitch, pose.roll);
  return {
    x: pose.x + dx * right[0] + dy * up[0] - dz * back[0],
    y: pose.y + dx * right[1] + dy * up[1] - dz * back[1],
    z: pose.z + dx * right[2] + dy * up[2] - dz * back[2],
  };
}

/** The camera shares the document's live pose; only derived state is local. */
export class Camera {
  constructor(pose) {
    this.pose = pose;
    this.cache = {};
  }
  get focalLength() {
    return FOCAL_LENGTH * (this.pose.mode === 'free' ? this.pose.freeZoom : 1);
  }
  get distance() {
    return this.pose.mode === 'free' ? 0 : FOCAL_LENGTH / this.pose.zoom;
  }
  advance(dt, orbiting) {
    if (orbiting && this.pose.mode !== 'free') this.pose.yaw = wrapYaw(this.pose.yaw + dt * 0.12);
  }
  toCameraSpace(p, out) {
    const pose = this.pose;
    const free = pose.mode === 'free';
    const yaw = free ? pose.freeYaw : pose.yaw;
    const pitch = free ? pose.freePitch : pose.pitch;
    const roll = free ? pose.roll : 0;
    const c = this.cache;
    if (c.free !== free || c.yaw !== yaw || c.pitch !== pitch || c.roll !== roll) {
      c.free = free;
      c.yaw = yaw;
      c.pitch = pitch;
      c.roll = roll;
      c.basis = free ? freeBasis(yaw, pitch, roll) : orbitBasis(yaw, pitch);
    }

    const [right, up, back] = c.basis;
    const x = p.x - (free ? pose.x : 0);
    const y = p.y - (free ? pose.y : 0);
    const z = p.z - (free ? pose.z : 0);
    out.x = right[0] * x + right[1] * y + right[2] * z;
    out.y = up[0] * x + up[1] * y + up[2] * z;
    out.z = back[0] * x + back[1] * y + back[2] * z;
    out.depth = free ? back[0] * p.x + back[1] * p.y + back[2] * p.z : out.z;
    return out;
  }
}
