/**
 * A ring is one orbital circle: a set of `numPoints` particles sharing a radius,
 * an orientation and a rotation phase.
 *
 * One plane angle rotates about X, then Z. Its sine and cosine are shared by both
 * rotations and refreshed only when the plane changes.
 */

const TAU = 2 * Math.PI;

/**
 * @typedef {object} Ring
 * @property {number} seq Monotonic creation index. Drives orientation and direction, so a
 *   ring's orientation is a pure function of when it was created.
 * @property {number} radialSlot Cyclic radial position, independent of orientation.
 * @property {number} radius World units.
 * @property {number} angle Rotation about X and then Z, radians, in [0, 2π). Equal to
 *   `seq * planeAngle` modulo a full turn, so successive rings always differ by exactly one
 *   tilt increment, however long the scene runs.
 * @property {1|-1} direction Rotation sense; alternates between successive rings.
 * @property {number} phase Accumulated rotation, radians. Advanced by `dt * speed`, never
 *   derived from absolute time — this is what makes speed changes continuous.
 * @property {number} planeCos
 * @property {number} planeSin
 * @property {number} phaseCos
 * @property {number} phaseSin
 * @property {number} opacity 0..1: the lower of the fade-in and fade-out envelopes.
 * @property {boolean} appearing True while a spawned ring is fading in.
 * @property {number} appearElapsed Seconds spent fading in.
 * @property {boolean} fading True once the ring has been evicted and is fading out.
 * @property {number} fadeElapsed Seconds spent fading out.
 */

/**
 * @param {object} params
 * @param {number} params.seq
 * @param {number} params.radius
 * @param {number} params.planeAngle Tilt increment per ring, radians.
 * @returns {Ring}
 */
export function createRing({ seq, radius, planeAngle }) {
  return orientRing(
    {
      seq,
      radius,
      radialSlot: 0,
      direction: seq % 2 === 0 ? 1 : -1,
      phase: 0,
      phaseCos: 1,
      phaseSin: 0,
      opacity: 1,
      appearing: false,
      appearElapsed: 0,
      fading: false,
      fadeElapsed: 0,
    },
    planeAngle
  );
}

/** Set the shared X/Z rotation without touching the accumulated particle phase. */
export function orientRing(ring, planeAngle) {
  // Reducing the product, not the index, keeps every step between consecutive rings equal
  // to `planeAngle`; reducing `seq` alone breaks the sweep whenever 48 · planeAngle is not
  // a whole number of turns. Doubles keep seq · planeAngle within ~1e-8 rad for seq < 1e7.
  ring.angle = (ring.seq * planeAngle) % TAU;
  ring.planeCos = Math.cos(ring.angle);
  ring.planeSin = Math.sin(ring.angle);
  return ring;
}

/**
 * Mark a freshly spawned ring as fading in from zero opacity.
 *
 * @param {Ring} ring
 * @returns {Ring}
 */
export function beginAppearing(ring) {
  ring.appearing = true;
  ring.appearElapsed = 0;
  ring.opacity = 0;
  return ring;
}

/**
 * Opacity envelope: fade-in and fade-out are both linear over `fadeDuration`, and the
 * lower one wins, so evicting a ring that is still appearing never makes it jump.
 *
 * @param {Ring} ring
 * @param {number} fadeDuration Seconds.
 * @returns {{opacity: number, out: number}} `out` alone decides when a ring is removed.
 */
function envelope(ring, fadeDuration) {
  const out = !ring.fading
    ? 1
    : fadeDuration > 0
      ? Math.max(0, 1 - ring.fadeElapsed / fadeDuration)
      : 0;
  const into = !ring.appearing || fadeDuration <= 0 ? 1 : ring.appearElapsed / fadeDuration;
  return { opacity: Math.min(out, into), out };
}

/**
 * Advance a ring's rotation phase and fade state.
 *
 * A zero `dt` is valid: it refreshes the cached trigonometry and opacity in place.
 *
 * @param {Ring} ring
 * @param {number} dt Seconds.
 * @param {number} speed Radians per second.
 * @param {number} fadeDuration Seconds; used for both fade-in and fade-out.
 * @returns {boolean} False once the ring has fully faded out and should be removed.
 */
export function stepRing(ring, dt, speed, fadeDuration) {
  ring.phase += dt * speed * ring.direction;
  ring.phaseCos = Math.cos(ring.phase);
  ring.phaseSin = Math.sin(ring.phase);

  if (!ring.fading && !ring.appearing) return true;

  if (ring.appearing) {
    ring.appearElapsed += dt;
    if (ring.appearElapsed >= fadeDuration) ring.appearing = false;
  }
  if (ring.fading) ring.fadeElapsed += dt;

  const { opacity, out } = envelope(ring, fadeDuration);
  ring.opacity = opacity;
  return out > 0;
}
