import { beginAppearing, createRing, stepRing } from './ring.js';

export function radialLevels(config) {
  return Math.floor((1 - config.innerRatio + 1e-10) / config.ringSpacing) + 1;
}

export function layoutRing(ring, config, index = 0) {
  if (config.spawnMode === 'static') {
    ring.radius =
      config.ringCount <= 1 ? 1 : 1 - (index * (1 - config.innerRatio)) / (config.ringCount - 1);
  } else {
    ring.radialSlot %= radialLevels(config);
    ring.radius = 1 - ring.radialSlot * config.ringSpacing;
  }
}

/**
 * Keep the newest `budget` live rings; older ones start fading out.
 *
 * @param {import('./ring.js').Ring[]} rings
 * @param {number} budget
 * @param {number} [elapsed=0] Seconds the eviction already lies in the past; credited to the
 *   newly fading rings so fade-out timing does not depend on the caller's step size.
 * @returns {import('./ring.js').Ring[]} Rings evicted by this call.
 */
export function evictOldest(rings, budget, elapsed = 0) {
  const evicted = [];
  // Walk newest to oldest without allocating a filtered copy of the ring list.
  for (let index = rings.length - 1; index >= 0; index--) {
    const ring = rings[index];
    if (!ring.fading && budget-- <= 0) {
      ring.fading = true;
      ring.fadeElapsed = elapsed;
      evicted.push(ring);
    }
  }
  return evicted;
}

/** Build the static set or the initial generative population. */
export function initialRings(config, population = 'full') {
  const isStatic = config.spawnMode === 'static';
  if (!isStatic && config.spawnMode !== 'generative') {
    throw new Error(`Unknown spawn mode "${config.spawnMode}".`);
  }
  const count = isStatic ? config.ringCount : population === 'intro' ? 1 : config.maxRings;
  return Array.from({ length: count }, (_, seq) => {
    const ring = createRing({ seq, radius: 1, planeAngle: config.planeAngle });
    if (!isStatic) ring.radialSlot = seq % radialLevels(config);
    layoutRing(ring, config, seq);
    return ring;
  });
}

/**
 * Spawn generative rings, dropping excess debt after an unusually long frame.
 *
 * Each spawn happens at an exact multiple of `circleInterval`, which usually falls inside the
 * step rather than at its end. The leftover `sinceSpawn` is how long ago that was, so the new
 * ring is advanced by it (phase and fade-in) and the ring it evicts starts fading at the same
 * moment. Ring state is then independent of step size, so exports at 24 and 120 FPS agree.
 * Call after the existing rings have been stepped through the same interval.
 */
export function spawnRings(state, dt, config) {
  state.sinceSpawn += dt;
  const { speed, fadeDuration } = config;
  let remaining = config.maxRings;
  while (state.sinceSpawn >= config.circleInterval && remaining-- > 0) {
    state.sinceSpawn -= config.circleInterval;
    const ago = state.sinceSpawn;
    state.seq++;
    const ring = beginAppearing(
      createRing({ seq: state.seq, radius: 1, planeAngle: config.planeAngle })
    );
    ring.radialSlot = state.nextRadialSlot % radialLevels(config);
    layoutRing(ring, config);
    state.nextRadialSlot = (ring.radialSlot + 1) % radialLevels(config);
    stepRing(ring, ago, speed, fadeDuration);
    state.rings.push(ring);
    for (const evicted of evictOldest(state.rings, config.maxRings, ago)) {
      stepRing(evicted, 0, speed, fadeDuration);
    }
  }
  if (state.sinceSpawn >= config.circleInterval) state.sinceSpawn = 0;
  evictOldest(state.rings, config.maxRings);
}
