import { orbitPoint } from './geometry/euclidean.js';
import { advanceRing, createRing, leaveRing, orientRing, TIME_EPSILON } from './ring.js';

export const PARTICLE_BUDGET = 4000;

/** One three-dimensional simulation. The validated parameters are shared with its artwork. */
export class Scene {
  constructor(parameters, rangeMode, population = 'full') {
    this.parameters = parameters;
    this.restart(population, rangeMode);
  }
  get particleCount() {
    return this.rings.length * this.parameters.numPoints;
  }
  get nextSpawnAt() {
    return this.spawnOrigin + this.spawnNumber * this.parameters.circleInterval;
  }
  #radialLevels() {
    const { innerRatio, ringSpacing } = this.parameters;
    return Math.floor((1 - innerRatio + 1e-10) / ringSpacing) + 1;
  }
  #layout(ring, index) {
    const { spawnMode, ringCount, innerRatio, ringSpacing } = this.parameters;
    if (spawnMode === 'static') {
      ring.radius = ringCount <= 1 ? 1 : 1 - (index * (1 - innerRatio)) / (ringCount - 1);
    } else {
      ring.radialSlot %= this.#radialLevels();
      ring.radius = 1 - ring.radialSlot * ringSpacing;
    }
  }
  restart(population = 'full', rangeMode = this.rangeMode) {
    this.rangeMode = rangeMode;
    const { spawnMode, ringCount, maxRings, planeAngle } = this.parameters;
    const isStatic = spawnMode === 'static';
    const count = isStatic ? ringCount : population === 'intro' ? 1 : maxRings;
    this.time = 0;
    this.seq = count - 1;
    this.nextRadialSlot = count % this.#radialLevels();
    this.spawnOrigin = isStatic ? Infinity : 0;
    this.spawnNumber = 1;
    this.rings = Array.from({ length: count }, (_, seq) => {
      const ring = createRing(seq, planeAngle, 0, 0);
      if (!isStatic) ring.radialSlot = seq % this.#radialLevels();
      this.#layout(ring, seq);
      return ring;
    });
    this.#enforceBudget();
  }
  #enforceBudget() {
    if (this.rangeMode !== 'safe') return;
    const capacity = Math.floor(PARTICLE_BUDGET / this.parameters.numPoints);
    if (this.rings.length > capacity) this.rings.splice(0, this.rings.length - capacity);
  }
  #evictOldest() {
    const { fadeDuration, maxRings } = this.parameters;
    let remaining = maxRings;
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const ring = this.rings[i];
      if (
        ring.lifecycle !== 'leaving' &&
        remaining-- <= 0 &&
        !leaveRing(ring, this.time, fadeDuration)
      )
        this.rings.splice(i, 1);
    }
  }
  /** Apply updated document fields and return whether the scene was rebuilt. */
  update(keys, rangeMode) {
    this.rangeMode = rangeMode;
    const { spawnMode, planeAngle } = this.parameters;
    const generative = spawnMode === 'generative';
    if (keys.has('spawnMode') || (!generative && keys.has('ringCount'))) {
      this.restart();
      return true;
    }
    const planes = keys.has('planeAngle');
    const radii = keys.has('innerRatio') || (generative && keys.has('ringSpacing'));
    if (planes || radii) {
      this.rings.forEach((ring, i) => {
        if (planes) orientRing(ring, planeAngle);
        if (radii) this.#layout(ring, i);
      });
      if (generative && radii) this.nextRadialSlot %= this.#radialLevels();
    }
    if (generative) {
      if (keys.has('circleInterval') && this.spawnOrigin !== Infinity) {
        this.spawnOrigin = this.time;
        this.spawnNumber = 1;
      }
      if (keys.has('maxRings')) this.#evictOldest();
    }
    this.#enforceBudget();
    return false;
  }
  #advanceTo(time) {
    const dt = time - this.time;
    if (dt <= 0) return;
    let surviving = 0;
    for (const ring of this.rings) {
      if (advanceRing(ring, dt, time, this.parameters.speed)) this.rings[surviving++] = ring;
    }
    this.rings.length = surviving;
    this.time = time;
  }
  disablePeriodicBirths() {
    this.spawnOrigin = Infinity;
  }
  spawn() {
    const ring = createRing(
      ++this.seq,
      this.parameters.planeAngle,
      this.time,
      this.parameters.fadeDuration
    );
    ring.radialSlot = this.nextRadialSlot;
    this.#layout(ring, 0);
    this.nextRadialSlot = (ring.radialSlot + 1) % this.#radialLevels();
    this.rings.push(ring);
    this.#evictOldest();
    this.#enforceBudget();
  }
  /** All callers advance at most 0.1 s; the minimum spawn interval is 0.2 s.
   * At most one spawn is due per step. Integrate exactly to the event before evicting. */
  advance(dt, spawnAtEnd = true) {
    if (!Number.isFinite(dt) || dt < 0 || dt > 0.1)
      throw new RangeError('Simulation delta must be between 0 and 0.1 seconds.');
    const target = this.time + dt;
    const boundary = target + (spawnAtEnd ? TIME_EPSILON : -TIME_EPSILON);
    const due = this.nextSpawnAt;
    if (due <= boundary) {
      this.#advanceTo(Math.min(target, Math.max(this.time, due)));
      this.spawn();
      this.spawnNumber++;
    }
    this.#advanceTo(target);
  }
  /** Visit particles in creation order, reusing a single transient position. */
  forEachParticle(callback) {
    const count = this.parameters.numPoints;
    const position = { x: 0, y: 0, z: 0 };
    for (const ring of this.rings) {
      for (let i = 0; i < count; i++) {
        orbitPoint(ring, i, count, position);
        callback(position, ring, i);
      }
    }
  }
}
