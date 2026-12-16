import { flyPatch, orbitPatch, zoomPatch } from '../view/camera.js';

const MOVES = {
  ArrowLeft: [-24, 0],
  ArrowRight: [24, 0],
  ArrowUp: [0, -24],
  ArrowDown: [0, 24],
};
const ZOOM_KEYS = ['+', '=', '-', '_'];
const FLIGHT_KEYS = {
  a: [-0.08, 0, 0],
  d: [0.08, 0, 0],
  q: [0, -0.08, 0],
  e: [0, 0.08, 0],
  w: [0, 0, 0.08],
  s: [0, 0, -0.08],
};
const WHEEL_ZOOM_RATE = Math.log(1.08) / 100;

/** One authored edit per pointer, keyboard or wheel gesture. */
export class CameraInteraction {
  constructor(app) {
    this.app = app;
    this.canvas = app.el.canvas;
    this.pointers = new Map();
    this.keys = new Set();
    this.mode = null;
    this.wheelTimer = null;
    app.on(this.canvas, 'pointerdown', (event) => this.pointerdown(event));
    app.on(this.canvas, 'pointermove', (event) => this.pointermove(event));
    app.on(this.canvas, 'pointerup', (event) => this.pointerup(event));
    for (const type of ['pointercancel', 'lostpointercapture']) {
      app.on(this.canvas, type, (event) => {
        if (this.pointers.has(event.pointerId)) this.cancel();
      });
    }
    app.on(this.canvas, 'wheel', (event) => this.wheel(event), { passive: false });
    app.on(this.canvas, 'dblclick', () => app.recenter());
    app.on(this.canvas, 'blur', () => {
      if (this.mode === 'keyboard') this.finish();
    });
    app.on(app.doc, 'keyup', (event) => {
      this.keys.delete(event.code);
      if (this.mode === 'keyboard' && !this.keys.size) this.finish();
    });
    app.on(window, 'blur', () => this.finish());
  }
  get active() {
    return this.mode !== null;
  }
  begin(mode) {
    if (this.mode !== mode) {
      if (this.active) this.finish();
      else this.app.commit();
      this.mode = mode;
    }
    this.app.begin('camera');
  }
  change(patch) {
    // A previously focused control can commit on blur after pointerdown.
    this.app.begin('camera');
    this.app.edit({ camera: patch });
  }
  distance() {
    const [a, b] = [...this.pointers.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  }
  pointerdown(event) {
    if (this.app.document.view !== '3d' || this.pointers.size >= 2 || event.button !== 0) return;
    this.canvas.focus({ preventScroll: true });
    this.begin('pointer');
    this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    this.canvas.setPointerCapture(event.pointerId);
    this.anchor = { x: event.clientX, y: event.clientY };
    if (this.pointers.size === 2) this.spread = this.distance();
  }
  pointermove(event) {
    if (!this.pointers.has(event.pointerId)) return;
    const previous = this.pointers.get(event.pointerId);
    this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const pose = this.app.document.camera;
    if (this.pointers.size === 2) {
      const distance = this.distance();
      const patch = this.spread > 0 && distance > 0 ? zoomPatch(pose, this.spread / distance) : {};
      if (pose.mode === 'free')
        Object.assign(
          patch,
          flyPatch(
            pose,
            (previous.x - event.clientX) * 0.003,
            (event.clientY - previous.y) * 0.003,
            0
          )
        );
      this.change(patch);
      this.spread = distance;
    } else {
      this.change(orbitPatch(pose, event.clientX - this.anchor.x, event.clientY - this.anchor.y));
      this.anchor = { x: event.clientX, y: event.clientY };
    }
  }
  pointerup(event) {
    const previous = this.pointers.get(event.pointerId);
    if (!previous) return;
    if (
      Number.isFinite(event.clientX) &&
      Number.isFinite(event.clientY) &&
      (event.clientX !== previous.x || event.clientY !== previous.y)
    )
      this.pointermove(event);
    this.pointers.delete(event.pointerId);
    if (this.canvas.hasPointerCapture(event.pointerId))
      this.canvas.releasePointerCapture(event.pointerId);
    this.spread = 0;
    this.anchor = [...this.pointers.values()][0] ?? null;
    if (!this.pointers.size) this.finish();
  }
  keydown(event) {
    const pose = this.app.document.camera;
    const flight =
      pose.mode === 'free' && this.app.preferences?.shortcuts !== false
        ? FLIGHT_KEYS[event.key.toLowerCase()]
        : null;
    if (
      event.target !== this.canvas ||
      this.app.document.view !== '3d' ||
      (!MOVES[event.key] && !ZOOM_KEYS.includes(event.key) && !flight)
    )
      return false;
    event.preventDefault();
    this.begin('keyboard');
    this.keys.add(event.code);
    this.change(
      flight
        ? flyPatch(pose, ...flight)
        : MOVES[event.key]
          ? orbitPatch(pose, ...MOVES[event.key])
          : zoomPatch(pose, ['+', '='].includes(event.key) ? 1 / 1.12 : 1.12)
    );
    return true;
  }
  wheel(event) {
    if (
      this.app.document.view !== '3d' ||
      !event.cancelable ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.shiftKey
    )
      return;
    const mode = event.deltaMode;
    const unit = mode === 1 ? 16 : mode === 2 ? this.canvas.clientHeight : 1;
    const pixels = event.deltaY * unit;
    if (!Number.isFinite(pixels) || pixels === 0) return;
    event.preventDefault();
    this.canvas.focus({ preventScroll: true });
    this.begin('wheel');
    // Bound the exponent before exp(); the authored camera still clamps zoom to its domain.
    const factor = Math.exp(Math.max(-10, Math.min(10, WHEEL_ZOOM_RATE * pixels)));
    this.change(zoomPatch(this.app.document.camera, factor));
    clearTimeout(this.wheelTimer);
    this.wheelTimer = setTimeout(() => this.finish(), 250);
  }
  clear() {
    clearTimeout(this.wheelTimer);
    this.wheelTimer = null;
    const ids = [...this.pointers.keys()];
    this.pointers.clear();
    this.keys.clear();
    this.mode = null;
    for (const id of ids)
      if (this.canvas.hasPointerCapture(id)) this.canvas.releasePointerCapture(id);
  }
  finish() {
    if (!this.active) return;
    this.clear();
    this.app.commit();
  }
  cancel() {
    if (!this.active) return;
    this.clear();
    this.app.cancelEdit();
  }
}
