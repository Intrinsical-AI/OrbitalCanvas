/**
 * Particle shapes.
 *
 * A shape traces one particle at an already-projected screen position and radius. The
 * renderer applies perspective scaling in 3D; the 2D view keeps every radius uniform.
 */

const PHI = (1 + Math.sqrt(5)) / 2;

/**
 * The twelve vertices of a regular icosahedron, normalised to the unit sphere.
 *
 * @type {Array<[number, number, number]>}
 */
const ICOSAHEDRON_VERTICES = [
  [-1, PHI, 0],
  [1, PHI, 0],
  [-1, -PHI, 0],
  [1, -PHI, 0],
  [0, -1, PHI],
  [0, 1, PHI],
  [0, -1, -PHI],
  [0, 1, -PHI],
  [PHI, 0, -1],
  [PHI, 0, 1],
  [-PHI, 0, -1],
  [-PHI, 0, 1],
].map(([x, y, z]) => {
  const len = Math.hypot(x, y, z);
  return [x / len, y / len, z / len];
});

// Adjacent unit-sphere vertices have the maximum dot product among distinct vertices.
const ICOSAHEDRON_EDGES = [];
for (const [a, [ax, ay, az]] of ICOSAHEDRON_VERTICES.entries()) {
  for (let b = a + 1; b < ICOSAHEDRON_VERTICES.length; b++) {
    const [bx, by, bz] = ICOSAHEDRON_VERTICES[b];
    if (ax * bx + ay * by + az * bz > 0) ICOSAHEDRON_EDGES.push([a * 3, b * 3]);
  }
}

/**
 * @typedef {object} ShapeContext
 * @property {number} sx Logical x.
 * @property {number} sy Logical y.
 * @property {number} radius Particle radius in logical units, perspective already applied.
 * @property {number} time Simulated seconds, for shapes that animate.
 * @property {number} pixelScale CSS pixels per logical unit, for level of detail.
 *
 * @typedef {(ctx: CanvasRenderingContext2D, s: ShapeContext) => void} Shape
 * A shape appends particle subpaths. The renderer draws one path per opacity level.
 */

/** Below this cluster radius (CSS pixels) the twelve sub-discs are indistinguishable. */
const CLUSTER_LOD_RADIUS = 1.5;

/**
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} x
 * @param {number} y
 * @param {number} radius
 */
function traceDisc(ctx, x, y, radius) {
  ctx.moveTo(x + radius, y);
  ctx.arc(x, y, radius, 0, Math.PI * 2);
}

/** @type {Shape} */
function disc(ctx, { sx, sy, radius }) {
  traceDisc(ctx, sx, sy, radius);
}

/**
 * Tumbled vertices `[x, y, radiusFactor]` × 12. All particles at the same simulation
 * time share both the orientation and the depth-dependent sub-disc sizes.
 */
const tumbled = new Float64Array(ICOSAHEDRON_VERTICES.length * 3);
let tumbledAt = NaN;

/** @param {number} time */
function tumble(time) {
  if (time === tumbledAt) return;
  tumbledAt = time;
  const cosA = Math.cos(time * 0.8);
  const sinA = Math.sin(time * 0.8);
  const cosB = Math.cos(time * 0.6);
  const sinB = Math.sin(time * 0.6);
  let k = 0;
  for (const [vx, vy, vz] of ICOSAHEDRON_VERTICES) {
    // Tumble about Y, then about X.
    const zy = -vx * sinA + vz * cosA;
    tumbled[k++] = vx * cosA + vz * sinA;
    tumbled[k++] = vy * cosB - zy * sinB;
    const z = vy * sinB + zy * cosB;
    tumbled[k++] = 0.7 + 0.28 * z; // [0.42, 0.98] on the unit sphere.
  }
}

/**
 * Each particle is a cluster of twelve small discs at the vertices of a slowly tumbling
 * icosahedron, with sub-disc size modulated by the vertex's own depth.
 *
 * @type {Shape}
 */
function icosahedron(ctx, { sx, sy, radius, time, pixelScale }) {
  const clusterRadius = radius * 1.8;
  if (clusterRadius * pixelScale < CLUSTER_LOD_RADIUS) {
    traceDisc(ctx, sx, sy, clusterRadius);
    return;
  }

  tumble(time);
  for (let k = 0; k < tumbled.length; k += 3) {
    traceDisc(
      ctx,
      sx + tumbled[k] * clusterRadius,
      sy + tumbled[k + 1] * clusterRadius,
      radius * tumbled[k + 2]
    );
  }
}

/** @type {Shape} */
function wireframe(ctx, { sx, sy, radius, time, pixelScale }) {
  const clusterRadius = radius * 1.8;
  if (clusterRadius * pixelScale < CLUSTER_LOD_RADIUS) {
    traceDisc(ctx, sx, sy, clusterRadius * 0.5);
    return;
  }
  tumble(time);
  for (const [a, b] of ICOSAHEDRON_EDGES) {
    ctx.moveTo(sx + tumbled[a] * clusterRadius, sy + tumbled[a + 1] * clusterRadius);
    ctx.lineTo(sx + tumbled[b] * clusterRadius, sy + tumbled[b + 1] * clusterRadius);
  }
}

function polygon(count, angle) {
  const [[firstX, firstY], ...rest] = Array.from({ length: count }, (_, i) => {
    const a = angle + (i * 2 * Math.PI) / count;
    return [Math.cos(a), Math.sin(a)];
  });
  /** @type {Shape} */
  return (ctx, { sx, sy, radius }) => {
    ctx.moveTo(sx + firstX * radius, sy + firstY * radius);
    for (const [x, y] of rest) ctx.lineTo(sx + x * radius, sy + y * radius);
    ctx.closePath();
  };
}

const shapes = Object.freeze({
  disc,
  icosahedron,
  triangle: polygon(3, -Math.PI / 2),
  square: polygon(4, -Math.PI / 4),
  diamond: polygon(4, 0),
  wireframe,
});

/**
 * @param {string} id
 * @returns {Shape}
 * @throws {Error} If `id` is not registered.
 */
export function getShape(id) {
  if (!Object.hasOwn(shapes, id)) throw new Error(`Unknown particle shape "${id}".`);
  return shapes[id];
}
