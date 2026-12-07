const FIT_MARGIN = 1.12;

/** One scene, two projections. The validated camera never enters the unit sphere:
 * its minimum distance is (1400 / 380) / 3 > 1. No near-plane clipping is needed. */
export function createProjector(view, camera) {
  let cx, cy, scale;
  const perspective = view === '3d';
  const cameraPoint = { x: 0, y: 0, z: 0 };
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
          const w = camera.focalLength / (camera.distance - c.z);
          out.sx = cx + c.x * w * scale;
          out.sy = cy - c.y * w * scale;
          out.scale = w;
          out.depth = c.z;
          return out;
        }
      : (p, out) => {
          out.sx = cx + p.x * scale;
          out.sy = cy - p.y * scale;
          out.scale = 1;
          out.depth = 0;
          return out;
        },
  };
}
