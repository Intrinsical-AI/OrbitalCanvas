/** One scheduled callback owns both the running clock and invalidated paused frames. */
export class Animation {
  constructor(advance, paint, syncControls, needsResize = () => false) {
    this.advance = advance;
    this.paint = paint;
    this.syncControls = syncControls;
    this.needsResize = needsResize;
    this.running = false;
    this.request = null;
    this.dirty = this.clear = this.sync = false;
    this.destroyed = false;
  }
  // A transient layout can return to the painted size before the callback runs.
  get needsPaint() {
    return this.dirty || this.needsResize();
  }
  schedule() {
    if (
      this.destroyed ||
      this.request !== null ||
      (!this.running && !this.sync && !this.needsPaint)
    )
      return;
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
      this.#flush(dt, this.running);
      this.schedule();
    });
    this.request = request;
  }
  #cancelRequest() {
    if (this.request !== null) cancelAnimationFrame(this.request);
    this.request = null;
  }
  invalidate({ clear = false, sync = false, repaint = true } = {}) {
    if (this.destroyed) return;
    this.dirty ||= repaint || clear;
    this.clear ||= clear;
    this.sync ||= sync;
    this.schedule();
  }
  #flush(dt, force = false) {
    const paint = force || this.needsPaint;
    const { clear, sync } = this;
    this.dirty = this.clear = this.sync = false;
    if (sync) this.syncControls();
    if (paint) this.paint(dt, clear);
  }
  start() {
    if (this.running || this.destroyed) return;
    this.running = true;
    this.lastTime = performance.now();
    this.schedule();
  }
  stop() {
    this.running = false;
    if (!this.sync && !this.needsPaint) this.#cancelRequest();
  }
  flush() {
    if (this.destroyed || (this.running && !this.sync && !this.needsPaint)) return;
    this.#cancelRequest();
    this.#flush(0);
    this.schedule();
  }
  destroy() {
    this.destroyed = true;
    this.running = false;
    this.#cancelRequest();
    this.dirty = this.clear = this.sync = false;
  }
}
