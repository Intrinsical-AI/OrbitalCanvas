import { DEFAULTS } from '../model/parameters.js';

const TAU = 2 * Math.PI;
export const TIME_EPSILON = 1e-9;
const FADE_DURATION = DEFAULTS.fadeDuration;

/** Ring orientation is a function of creation index; phase is integrated independently. */
export function orientRing(ring, planeAngle) {
  ring.angle = (ring.seq * planeAngle) % TAU;
  ring.planeCos = Math.cos(ring.angle);
  ring.planeSin = Math.sin(ring.angle);
}

export function createRing(seq, planeAngle, time, appearing) {
  const ring = {
    seq,
    radialSlot: 0,
    radius: 1,
    direction: seq % 2 === 0 ? 1 : -1,
    phase: 0,
    phaseCos: 1,
    phaseSin: 0,
    lifecycle: appearing ? 'appearing' : 'steady',
    transitionAt: time,
    opacity: appearing ? 0 : 1,
    opacityFrom: 0,
  };
  orientRing(ring, planeAngle);
  return ring;
}

/** An outgoing ring starts from its actual opacity, even if still appearing. */
export function leaveRing(ring, time) {
  ring.lifecycle = 'leaving';
  ring.transitionAt = time;
  ring.opacityFrom = ring.opacity;
}

export function advanceRing(ring, dt, time, speed) {
  ring.phase += dt * speed * ring.direction;
  ring.phaseCos = Math.cos(ring.phase);
  ring.phaseSin = Math.sin(ring.phase);
  if (ring.lifecycle === 'steady') return true;
  const elapsed = Math.max(0, time - ring.transitionAt);
  const complete = elapsed + TIME_EPSILON >= FADE_DURATION;
  if (ring.lifecycle === 'leaving') {
    ring.opacity = complete ? 0 : ring.opacityFrom * (1 - elapsed / FADE_DURATION);
    return !complete;
  }
  ring.opacity = complete ? 1 : elapsed / FADE_DURATION;
  if (complete) ring.lifecycle = 'steady';
  return true;
}
