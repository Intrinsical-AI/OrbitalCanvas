import { getShape } from './shapes.js';
import { PARTICLE_BUDGET } from '../core/scene.js';

/** Alpha range applied as a depth cue in the 3D view. */
const DEPTH_ALPHA_MIN = 0.4;
const DEPTH_ALPHA_MAX = 1;

/**
 * Particles are filled in this many opacity levels, one path and one `fill()` per level.
 * Levels are drawn in ascending opacity, which in 3D is roughly far to near.
 */
const ALPHA_LEVELS = 16;

/**
 * Chords are stroked in this many opacity levels. Fading rings and, in 3D, the depth cue
 * spread chords across levels; eight keeps the depth gradient smooth at eight strokes at most.
 */
const CHORD_LEVELS = 8;

/**
 * The translucent trail fill stalls short of the background once a pixel is close enough that
 * the per-frame change rounds to zero. Chromium's rounding lets a fade to black converge, but
 * a fade to white sticks: at trail alpha 0.02 whole trails stay ~50 levels grey forever.
 * Every half-second an additive fill of the background at `GHOST_NUDGE`
 * steps stalled pixels up to it. Against black the additive fill adds nothing.
 */
const GHOST_SWEEP_SECONDS = 0.5;
const GHOST_NUDGE = 10 / 255;

// Sub-byte paint alpha rounds to zero on some Canvas2D backings. Applying small
// fades less often also limits cumulative rounding in the float16 destination.
const MASK_FADE_STEP = 1 / 128;
const BYTE_FADE_STEP = 1 / 8;

/**
 * Glow blur in logical units, so it keeps its size relative to the artwork. Canvas
 * `shadowBlur` is measured in device pixels and ignores the current transform, so each frame
 * converts it with the logical scale and the viewport's device pixel ratio. A 720-pixel
 * artwork at DPR 1 blurs by exactly 16px.
 */
const GLOW_BLUR = 16;

// Keep each opacity level's peak capacity. Only the first `used` entries are current.
const makeBucket = () => ({ items: [], used: 0 });

/**
 * @typedef {{sx: number, sy: number, cx: number, cy: number, distance: number, scale: number,
 *   depth: number, opacity: number, depthCue: number, projectable: boolean, visible: boolean}} Slot
 *   `opacity` is the ring's fade; `depthCue` is the 3D depth attenuation, 1 in 2D.
 */

/**
 * Canvas2D renderer.
 *
 * Deliberately projection-agnostic: it asks a `Projector` where each particle lands and
 * never inspects the view mode. Everything that differs between 3D and 2D — perspective and
 * depth-modulated alpha — falls out of the projector's `usesDepthCue` flag and the
 * `scale`/`depth` fields it returns.
 */
/** @typedef {Partial<Record<'composite' | 'background' | 'particles' | 'edges',
 *   CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D>>} RenderTargets */

export class Renderer {
  /**
   * @param {CanvasRenderingContext2D} ctx
   * @param {{width: number, height: number, dpr: number}} surface
   */
  constructor(ctx, surface) {
    /** @type {RenderTargets} */
    this.targets = { composite: ctx };
    this.surface = surface;
    /**
     * Projection slots in particle order, reused between frames; the pool retains its peak
     * capacity, so only the first `count` slots belong to the current frame.
     * @type {Slot[]}
     */
    this.pool = [];
    /** Number of particles projected this frame. */
    this.count = 0;
    /** Pool indices of positive-opacity points, independent of clipping. */
    this.participating = [];
    /** @type {{items: Slot[], used: number}[]} */
    this.buckets = Array.from({ length: ALPHA_LEVELS }, makeBucket);
    /** Chord endpoint pool indices as flat pairs. @type {{items: number[], used: number}[]} */
    this.chordBuckets = Array.from({ length: CHORD_LEVELS }, makeBucket);
    /** Reused argument, consumed synchronously by the shape tracer. */
    this.shapeState = { sx: 0, sy: 0, radius: 0, time: 0, pixelScale: 1 };
    /** Device pixels per logical unit for the current frame. */
    this.deviceScale = 1;
    this.sweepElapsed = new WeakMap();
    this.transparentTrails = new WeakMap();
  }

  /**
   * Draw one frame. All passes share camera projection and opacity groups.
   *
   * @param {import('../core/scene.js').Scene} scene
   * @param {ReturnType<import('./projectors.js').createProjector>} projector
   * @param {typeof import('../model/parameters.js').DEFAULTS} parameters
   * @param {{background: string, foreground: string}} theme
   * @param {number} dt
   * @param {boolean} clear
   * @param {{time?:number, edgePeriod?:number, edgeStride?:number,
   *   points?:Array<{id:string|number,x:number,y:number,z:number,opacity:number}>,
   *   targets?:RenderTargets,
   *   background?:boolean, particles?:boolean, edges?:boolean}} options
   */
  render(scene, projector, parameters, theme, dt = 0, clear = false, options = {}) {
    const { width, height, dpr } = this.surface;
    const {
      time = scene.time,
      edgePeriod = Math.floor((time * 1000) / parameters.edgeFrequency),
      edgeStride,
      points,
      targets = this.targets,
      background = true,
      particles = true,
      edges = true,
    } = options;

    if (points !== undefined) validatePoints(points, scene.rangeMode);
    const drawParticles = particles && Boolean(targets.composite || targets.particles);
    const drawEdges =
      edges && parameters.chordAlpha > 0 && Boolean(targets.composite || targets.edges);
    const scale = Math.min(width, height) / 720;
    if (drawParticles || drawEdges) {
      projector.configure({ width: width / scale, height: height / scale });
      this.shapeState.pixelScale = scale;
      this.deviceScale = scale * dpr;
      this.#project(
        scene,
        projector,
        parameters.size,
        points,
        drawEdges && (edgeStride !== undefined || parameters.continuousChords)
      );
    }
    if (drawEdges) this.#collectEdges(projector, parameters, points, edgePeriod, edgeStride);

    for (const [layer, ctx] of Object.entries(targets)) {
      if (!ctx) continue;
      const composite = layer === 'composite';
      const opaque = background && (composite || layer === 'background');
      this.#fade(ctx, opaque ? theme.background : null, parameters.trailHalfLife, dt, clear);
      ctx.save();
      ctx.scale(scale, scale);
      if (drawParticles && (composite || layer === 'particles'))
        this.#drawParticles(ctx, time, parameters, theme);
      if (drawEdges && (composite || layer === 'edges'))
        this.#drawEdges(ctx, projector, time, parameters, theme);
      ctx.restore();
    }
  }

  /** Time-based trails. Transparent passes erase previous pixels at the same rate. */
  #fade(ctx, background, halfLife, dt, clear) {
    let alpha = clear ? 1 : trailOpacity(halfLife, dt);
    let mask;
    if (!background && alpha > 0 && alpha < 1) {
      let trail = this.transparentTrails.get(ctx);
      if (!trail) {
        const floating = ctx.getContextAttributes?.()?.colorType === 'float16';
        if (floating && this.alphaMask === undefined) this.alphaMask = createAlphaMask();
        trail = { elapsedHalfLives: 0, mask: floating ? this.alphaMask : null };
        this.transparentTrails.set(ctx, trail);
      }
      trail.elapsedHalfLives += dt / halfLife;
      alpha = trailOpacity(1, trail.elapsedHalfLives);
      if (alpha < (trail.mask ? MASK_FADE_STEP : BYTE_FADE_STEP)) return;
      trail.elapsedHalfLives = 0;
      mask = trail.mask;
    } else if (background || alpha === 1) this.transparentTrails.delete(ctx);
    if (alpha === 0) return;
    const { width, height } = ctx.canvas;
    ctx.save();
    // At fractional DPR the backing store can round up past the scaled CSS size.
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = mask ? 1 : alpha;
    ctx.globalCompositeOperation = background ? 'source-over' : 'destination-out';
    if (mask) {
      if (mask.alpha !== alpha) {
        mask.image.data[3] = alpha;
        mask.ctx.putImageData(mask.image, 0, 0);
        mask.alpha = alpha;
      }
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(mask.ctx.canvas, 0, 0, width, height);
    } else {
      ctx.fillStyle = background ?? '#000000';
      ctx.fillRect(0, 0, width, height);
    }
    let elapsed =
      background === '#ffffff' && halfLife > 0
        ? clear
          ? dt
          : (this.sweepElapsed.get(ctx) ?? 0) + dt
        : 0;
    if (elapsed + 1e-9 >= GHOST_SWEEP_SECONDS) {
      if (!clear) {
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = GHOST_NUDGE;
        ctx.fillRect(0, 0, width, height);
      }
      elapsed = Math.max(
        0,
        elapsed - Math.floor((elapsed + 1e-9) / GHOST_SWEEP_SECONDS) * GHOST_SWEEP_SECONDS
      );
    }
    this.sweepElapsed.set(ctx, elapsed);
    ctx.restore();
  }

  /**
   * Project every particle into the slot pool and assign it to an opacity level.
   *
   * The 3D depth cue is normalised to the fixed extent of the scene (radius 1)
   * rather than to each frame's depth range, so a particle's shade does
   * not shift when other rings spawn or rotate.
   *
   * @param {import('../core/scene.js').Scene} scene
   * @param {ReturnType<import('./projectors.js').createProjector>} projector
   */
  #project(scene, projector, size, points, trackParticipants) {
    for (const bucket of this.buckets) bucket.used = 0;
    const depthCue = projector.usesDepthCue;
    this.participating.length = 0;

    let i = 0;
    const add = (position, opacity) => {
      const slot = (this.pool[i] ??= {
        sx: 0,
        sy: 0,
        cx: 0,
        cy: 0,
        distance: 0,
        scale: 1,
        depth: 0,
        opacity: 1,
        depthCue: 1,
        projectable: true,
        visible: true,
      });
      if (trackParticipants && opacity > 0) this.participating.push(i);
      i += 1;
      projector.project(position, slot);
      slot.opacity = opacity;
      const depth = Math.min(1, Math.max(0, (slot.depth + 1) / 2));
      slot.depthCue = depthCue ? DEPTH_ALPHA_MIN + (DEPTH_ALPHA_MAX - DEPTH_ALPHA_MIN) * depth : 1;
      if (!slot.visible) return;
      const alpha = opacity * slot.depthCue;
      if (alpha <= 0.01 || size * slot.scale * this.shapeState.pixelScale <= 0.05) return;
      // Level k holds alphas in (k / L, (k + 1) / L) and is filled at its upper edge, so a
      // fully opaque particle is drawn at exactly 1.
      const level = Math.min(ALPHA_LEVELS - 1, Math.ceil(alpha * ALPHA_LEVELS) - 1);
      const bucket = this.buckets[level];
      bucket.items[bucket.used++] = slot;
    };
    if (points === undefined)
      scene.forEachParticle((position, ring) => add(position, ring.opacity));
    else for (const point of points) add(point, point.opacity);
    this.count = i;
  }

  #drawParticles(ctx, time, config, theme) {
    const { shapeState } = this;
    const trace = getShape(config.shape);
    const wire = config.shape === 'wireframe';

    ctx.save();
    const color = config.color === 'auto' ? theme.foreground : config.color;
    if (wire) {
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.min(1, config.size * 0.2);
    } else ctx.fillStyle = color;
    if (config.glow) {
      ctx.shadowColor = color;
      ctx.shadowBlur = GLOW_BLUR * this.deviceScale;
    }

    shapeState.time = time;
    for (let level = 0; level < ALPHA_LEVELS; level++) {
      const { items, used } = this.buckets[level];
      if (!used) continue;
      ctx.globalAlpha = (level + 1) / ALPHA_LEVELS;
      ctx.beginPath();
      for (let i = 0; i < used; i++) {
        const p = items[i];
        shapeState.sx = p.sx;
        shapeState.sy = p.sy;
        shapeState.radius = config.size * p.scale;
        trace(ctx, shapeState);
      }
      if (wire) ctx.stroke();
      else ctx.fill();
    }

    ctx.restore();
  }

  /** Bucket connections once, in point order before camera clipping. */
  #collectEdges(projector, config, points, period, edgeStride) {
    for (const bucket of this.chordBuckets) bucket.used = 0;
    let connections = 0;
    const connect = (a, b) => {
      const pa = this.pool[a];
      const pb = this.pool[b];
      if (!projector.canConnect(pa, pb)) return;
      const opacity = Math.min(pa.opacity, pb.opacity) * 0.5 * (pa.depthCue + pb.depthCue);
      if (opacity <= 0) return;
      const bucket =
        this.chordBuckets[Math.min(CHORD_LEVELS, Math.ceil(opacity * CHORD_LEVELS)) - 1];
      bucket.items[bucket.used++] = a;
      bucket.items[bucket.used++] = b;
      connections += 1;
    };

    const { count, participating } = this;
    if (edgeStride !== undefined) {
      const n = participating.length;
      if (n < 2) return;
      if (!Number.isInteger(edgeStride) || edgeStride < 1 || edgeStride >= n)
        throw new RangeError(`edgeStride must be between 1 and ${n - 1}.`);
      for (let a = 0; a < n; a++) connect(participating[a], participating[(a + edgeStride) % n]);
      return;
    }

    if (count < 2) return;
    const capacity =
      points !== undefined
        ? count
        : config.numPoints * (config.spawnMode === 'static' ? config.ringCount : config.maxRings);
    const skip = Math.floor(Math.abs(Math.sin(period * 0.1)) * (capacity / 3)) + 1;
    const stride = (skip + (period % capacity)) % capacity;
    for (let a = 0; a < count; a++) {
      let b = a + stride;
      if (b >= count) b -= capacity;
      if (b >= 0 && b < count && b !== a) connect(a, b);
    }
    if (config.continuousChords && connections === 0) {
      for (let a = 1; a < participating.length; a++)
        connect(participating[a - 1], participating[a]);
    }
  }

  #drawEdges(ctx, projector, time, config, theme) {
    ctx.save();
    ctx.strokeStyle = config.chromaticChords
      ? `hsl(${((time * 1000) / 20) % 360}, 100%, ${theme.background === '#ffffff' ? 35 : 70}%)`
      : theme.foreground;
    ctx.lineWidth = config.lineWidth;

    for (let level = 0; level < CHORD_LEVELS; level++) {
      const { items: pairs, used } = this.chordBuckets[level];
      if (!used) continue;
      ctx.globalAlpha = (config.chordAlpha * (level + 1)) / CHORD_LEVELS;
      ctx.beginPath();
      for (let k = 0; k < used; k += 2) {
        projector.traceSegment(ctx, this.pool[pairs[k]], this.pool[pairs[k + 1]]);
      }
      ctx.stroke();
    }
    ctx.restore();
  }
}

function validatePoints(points, rangeMode) {
  if (!Array.isArray(points)) throw new TypeError('Expected an ordered array of external points.');
  if (rangeMode === 'safe' && points.length > PARTICLE_BUDGET)
    throw new RangeError(`Safe mode allows at most ${PARTICLE_BUDGET} points.`);
  const ids = new Set();
  for (const point of points) {
    if (!point || (typeof point.id !== 'string' && !Number.isFinite(point.id)) || ids.has(point.id))
      throw new TypeError('Each external point needs a unique string or finite number ID.');
    if (
      ![point.x, point.y, point.z, point.opacity].every(Number.isFinite) ||
      point.opacity < 0 ||
      point.opacity > 1
    )
      throw new TypeError(`Invalid coordinates or opacity for external point ${point.id}.`);
    ids.add(point.id);
  }
}

function createAlphaMask() {
  // Pass the alpha as a float16 pixel. Even on a float16 canvas Chromium rounds
  // fillStyle/globalAlpha to a byte in this blend, freezing long trails at 120 FPS.
  try {
    const ctx =
      /** @type {(OffscreenCanvasRenderingContext2D & {
       *   getContextAttributes?: () => CanvasRenderingContext2DSettings & {colorType?: string}
       * }) | null} */ (new OffscreenCanvas(1, 1).getContext('2d', { colorType: 'float16' }));
    if (ctx?.getContextAttributes?.()?.colorType !== 'float16') return null;
    const image = new ImageData(new globalThis.Float16Array(4), 1, 1, {
      pixelFormat: 'rgba-float16',
    });
    return { ctx, image, alpha: -1 };
  } catch {
    return null;
  }
}

function trailOpacity(halfLife, dt) {
  return halfLife <= 0 ? 1 : 1 - Math.pow(2, -Math.max(0, dt) / halfLife);
}
