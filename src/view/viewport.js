/**
 * Backing-store density ceiling. DPR 3 uses 2.25× as many pixels as DPR 2 for each
 * full-canvas trail fill and each PNG snapshot.
 */
const MAX_DPR = 2;
const deviceDpr = () => window.devicePixelRatio || 1;

/** @returns {number} The device pixel ratio the backing store is sized for. */
export function currentDpr() {
  return Math.min(deviceDpr(), MAX_DPR);
}

/**
 * Device-pixel-ratio aware canvas sizing.
 *
 * The backing store is sized to `cssSize * dpr` and the context is scaled by the same
 * factor, so every other module can work in CSS pixels and still get a sharp image on HiDPI
 * displays. `dpr` is capped at `MAX_DPR`.
 */
export class Viewport {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {CanvasRenderingContext2D} ctx
   * @param {() => void} [onResize] Request a paint for a pending size change.
   */
  constructor(canvas, ctx, onResize) {
    this.canvas = canvas;
    this.ctx = ctx;
    this.onResize = onResize;
    /** CSS pixels. */
    this.width = 0;
    /** CSS pixels. */
    this.height = 0;
    this.dpr = 1;
    this.pending = null;

    this.onDprChange = () => this.measure();
    this.observer = new ResizeObserver(() => this.measure());
    this.observer.observe(canvas);
    this.measure({ notify: false });
    this.apply();
  }
  get needsResize() {
    return this.pending !== null;
  }

  /**
   * Keep the last painted frame intact until the next paint. Multiple layout
   * notifications before that paint only replace the pending dimensions.
   *
   * @param {{notify?: boolean}} [options] Omit notification when repainting immediately.
   */
  measure({ notify = true } = {}) {
    const rect = this.canvas.getBoundingClientRect();
    const rawDpr = deviceDpr();
    const dpr = Math.min(rawDpr, MAX_DPR);
    const cssWidth = Math.max(1, Math.round(rect.width));
    const cssHeight = Math.max(1, Math.round(rect.height));
    const pixelWidth = Math.round(cssWidth * dpr);
    const pixelHeight = Math.round(cssHeight * dpr);

    // A raw density change still needs a new query when the backing density stays capped.
    if (this.rawDpr !== rawDpr) {
      this.dprQuery?.removeEventListener('change', this.onDprChange);
      this.rawDpr = rawDpr;
      this.dprQuery = window.matchMedia(`(resolution: ${rawDpr}dppx)`);
      this.dprQuery.addEventListener('change', this.onDprChange);
    }

    if (
      this.canvas.width === pixelWidth &&
      this.canvas.height === pixelHeight &&
      this.width === cssWidth &&
      this.height === cssHeight &&
      this.dpr === dpr
    ) {
      this.pending = null;
      return;
    }

    const scheduled = this.needsResize;
    this.pending = { cssWidth, cssHeight, pixelWidth, pixelHeight, dpr };
    if (notify && !scheduled) this.onResize?.();
  }

  /** Apply the measured size immediately before painting. Resizing erases all pixels. */
  apply() {
    // A paint can precede the resolution media query's change event.
    if (this.rawDpr !== deviceDpr()) this.measure({ notify: false });
    if (!this.pending) return false;
    const { cssWidth, cssHeight, pixelWidth, pixelHeight, dpr } = this.pending;
    this.pending = null;
    if (this.canvas.width !== pixelWidth) this.canvas.width = pixelWidth;
    if (this.canvas.height !== pixelHeight) this.canvas.height = pixelHeight;
    this.width = cssWidth;
    this.height = cssHeight;
    this.dpr = dpr;

    // Resizing the backing store resets all context state, so the transform must be
    // reapplied here rather than once at startup.
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return true;
  }

  /** Detach the size observer and DPR listener. Call from the app's `destroy()`. */
  destroy() {
    this.observer.disconnect();
    this.dprQuery.removeEventListener('change', this.onDprChange);
  }
}
