/** One scheduled callback owns both the running clock and invalidated paused frames. */
export class Animation {
  constructor(advance, paint) {
    this.advance = advance;
    this.paint = paint;
    this.running = false;
    this.request = null;
    this.dirty = this.clear = this.sync = false;
    this.destroyed = false;
  }
  schedule() {
    if (this.destroyed || this.request !== null || (!this.running && !this.dirty)) return;
    const request = requestAnimationFrame((now) => {
      if (this.request !== request) return;
      this.request = null;
      if (this.destroyed) return;
      let dt = 0;
      if (this.running) {
        const elapsed = Math.max(0, (now - this.lastTime) / 1000);
        this.lastTime = now;
        dt = Math.min(0.1, Number.isFinite(elapsed) ? elapsed : 0);
        this.advance(dt, elapsed);
      }
      this.#paint(dt, this.running);
      this.schedule();
    });
    this.request = request;
  }
  #cancelRequest() {
    if (this.request !== null) cancelAnimationFrame(this.request);
    this.request = null;
  }
  invalidate({ clear = false, sync = false } = {}) {
    if (this.destroyed) return;
    this.dirty = true;
    this.clear ||= clear;
    this.sync ||= sync;
    this.schedule();
  }
  #paint(dt, force = false) {
    const { dirty, clear, sync } = this;
    this.dirty = this.clear = this.sync = false;
    if (dirty || force) this.paint(dt, clear, sync);
  }
  start() {
    if (this.running || this.destroyed) return;
    this.running = true;
    this.lastTime = performance.now();
    this.schedule();
  }
  stop() {
    this.running = false;
    if (!this.dirty) this.#cancelRequest();
  }
  flush() {
    if (this.destroyed) return;
    this.#cancelRequest();
    this.#paint(0);
    this.schedule();
  }
  destroy() {
    this.destroyed = true;
    this.running = false;
    this.#cancelRequest();
    this.dirty = this.clear = this.sync = false;
  }
}
