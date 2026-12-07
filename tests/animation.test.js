import { afterEach, expect, it, vi } from 'vitest';
import { Animation } from '../src/ui/animation.js';

function setup() {
  let id = 0;
  const frames = new Map();
  vi.stubGlobal('requestAnimationFrame', (callback) => {
    frames.set(++id, callback);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (id) => frames.delete(id));
  vi.spyOn(performance, 'now').mockReturnValue(0);
  const advance = vi.fn(),
    paint = vi.fn();
  const animation = new Animation(advance, paint);
  const frame = (time = 16) => {
    const pending = [...frames];
    for (const [id, callback] of pending) {
      frames.delete(id);
      callback(time);
    }
  };
  return { animation, frames, advance, paint, frame };
}
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it('coalesces paused invalidations and flushes without advancing the clock', () => {
  const { animation, frames, advance, paint } = setup();
  animation.invalidate({ sync: true });
  animation.invalidate({ clear: true });
  animation.invalidate();
  expect(frames.size).toBe(1);
  animation.flush();
  expect(advance).not.toHaveBeenCalled();
  expect(paint).toHaveBeenCalledExactlyOnceWith(0, true, true);
  expect(frames.size).toBe(0);
});
it('uses one request while running, bounds simulation delta and preserves pending paint on stop', () => {
  const { animation, frames, advance, paint, frame } = setup();
  animation.invalidate({ clear: true });
  animation.start();
  expect(frames.size).toBe(1);
  frame(200);
  expect(advance).toHaveBeenCalledWith(0.1, 0.2);
  expect(paint).toHaveBeenCalledWith(0.1, true, false);
  animation.invalidate({ sync: true });
  expect(frames.size).toBe(1);
  animation.stop();
  frame(220);
  expect(advance).toHaveBeenCalledOnce();
  expect(paint).toHaveBeenLastCalledWith(0, false, true);
  expect(frames.size).toBe(0);
});
it('destroy cancels pending work and ignores a late callback', () => {
  const { animation, frames, advance, paint } = setup();
  animation.start();
  const late = [...frames.values()][0];
  animation.destroy();
  late(10);
  animation.invalidate();
  animation.flush();
  expect(frames.size).toBe(0);
  expect(advance).not.toHaveBeenCalled();
  expect(paint).not.toHaveBeenCalled();
});
it('a cancelled callback cannot replace the new clock request after a flush', () => {
  const { animation, frames, advance, paint, frame } = setup();
  animation.start();
  const stale = [...frames.values()][0];
  animation.invalidate({ clear: true });
  animation.flush();
  expect(paint).toHaveBeenCalledExactlyOnceWith(0, true, false);
  expect(frames.size).toBe(1);
  stale(20);
  expect(frames.size).toBe(1);
  expect(advance).not.toHaveBeenCalled();
  frame(30);
  expect(advance).toHaveBeenCalledExactlyOnceWith(0.03, 0.03);
  expect(frames.size).toBe(1);
});
