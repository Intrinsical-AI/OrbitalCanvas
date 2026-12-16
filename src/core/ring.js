const TAU = 2 * Math.PI;
export const TIME_EPSILON = 1e-9;

/** Ring orientation is a function of creation index; phase is integrated independently. */
export function orientRing(ring, planeAngle) {
  ring.angle = (ring.seq * planeAngle) % TAU;
  ring.planeCos = Math.cos(ring.angle);
  ring.planeSin = Math.sin(ring.angle);
}

export function createRing(seq, planeAngle, time, fadeDuration) {
  const ring = {
    seq,
    radialSlot: 0,
    radius: 1,
    direction: seq % 2 === 0 ? 1 : -1,
    phase: 0,
    phaseCos: 1,
    phaseSin: 0,
    lifecycle: fadeDuration > 0 ? 'appearing' : 'steady',
    transitionAt: time,
    fadeDuration,
    opacity: fadeDuration > 0 ? 0 : 1,
    opacityFrom: 0,
  };
  orientRing(ring, planeAngle);
  return ring;
}

/** An outgoing ring starts from its actual opacity, even if still appearing. */
export function leaveRing(ring, time, fadeDuration) {
  ring.lifecycle = 'leaving';
  ring.transitionAt = time;
  ring.fadeDuration = fadeDuration;
  ring.opacityFrom = ring.opacity;
  if (fadeDuration === 0) ring.opacity = 0;
  return ring.opacity > 0;
}

export function advanceRing(ring, dt, time, speed) {
  ring.phase += dt * speed * ring.direction;
  ring.phaseCos = Math.cos(ring.phase);
  ring.phaseSin = Math.sin(ring.phase);
  if (ring.lifecycle === 'steady') return true;
  const elapsed = Math.max(0, time - ring.transitionAt);
  const complete = elapsed + TIME_EPSILON >= ring.fadeDuration;
  if (ring.lifecycle === 'leaving') {
    ring.opacity = complete ? 0 : ring.opacityFrom * (1 - elapsed / ring.fadeDuration);
    return !complete;
  }
  ring.opacity = complete ? 1 : elapsed / ring.fadeDuration;
  if (complete) ring.lifecycle = 'steady';
  return true;
}
