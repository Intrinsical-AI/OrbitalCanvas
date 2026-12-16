const FIT_MARGIN = 1.12;
const NEAR = 0.05;

/** One scene, with perspective and top-down projections. */
export function createProjector(view, camera) {
  let cx, cy, scale;
  const perspective = view === '3d';
  const cameraPoint = { x: 0, y: 0, z: 0, depth: 0 };
  const screenX = (x, w) => cx + x * w * scale;
  const screenY = (y, w) => cy - y * w * scale;
  return {
    id: view,
    usesDepthCue: perspective,
    configure({ width, height }) {
      scale = Math.min(width, height) / (2 * FIT_MARGIN);
      cx = width / 2;
      cy = height / 2;
    },
    project: perspective
      ? (p, out) => {
          const c = camera.toCameraSpace(p, cameraPoint);
          out.cx = c.x;
          out.cy = c.y;
          out.distance = camera.distance - c.z;
          out.depth = c.depth;
          out.projectable =
            Number.isFinite(c.x) &&
            Number.isFinite(c.y) &&
            Number.isFinite(out.distance) &&
            Number.isFinite(c.depth);
          out.visible = out.projectable && out.distance >= NEAR;
          if (out.visible) {
            out.scale = camera.focalLength / out.distance;
            out.sx = screenX(c.x, out.scale);
            out.sy = screenY(c.y, out.scale);
            out.projectable = out.visible = Number.isFinite(out.sx) && Number.isFinite(out.sy);
          }
          return out;
        }
      : (p, out) => {
          out.sx = cx + p.x * scale;
          out.sy = cy - p.y * scale;
          out.scale = 1;
          out.depth = 0;
          out.projectable = out.visible = Number.isFinite(out.sx) && Number.isFinite(out.sy);
          return out;
        },
    canConnect(a, b) {
      return a.projectable && b.projectable && (a.visible || b.visible);
    },
    traceSegment(ctx, a, b) {
      if (a.visible && b.visible) {
        ctx.moveTo(a.sx, a.sy);
        ctx.lineTo(b.sx, b.sy);
        return;
      }

      // Clip in camera space. A linear interpolation in screen space bends the segment.
      const front = a.visible ? a : b;
      const back = a.visible ? b : a;
      const span = Math.max(Math.abs(back.distance), front.distance);
      const t = (NEAR - back.distance) / span / (front.distance / span - back.distance / span);
      const w = camera.focalLength / NEAR;
      const x = screenX(back.cx * (1 - t) + front.cx * t, w);
      const y = screenY(back.cy * (1 - t) + front.cy * t, w);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      ctx.moveTo(front.sx, front.sy);
      ctx.lineTo(x, y);
    },
  };
}
