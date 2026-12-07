import { afterEach, expect, it, vi } from 'vitest';
import { App } from '../src/ui/app.js';
import { Scene } from '../src/core/scene.js';
import { defaultDocument } from '../src/model/document.js';

function setup() {
  return Object.assign(Object.create(App.prototype), {
    el: {
      budgetNotice: { textContent: '' },
      statusLine: { textContent: '' },
      storageNotice: { textContent: '' },
      diagnostics: { textContent: '', hidden: true },
      shortcuts: { open: false },
    },
    destroyed: false,
    statusTimer: null,
    doc: { hidden: false },
    preferences: { diagnostics: false },
    animation: { running: false, destroy: vi.fn() },
    cameraInteraction: { active: false },
    artwork: {
      scene: { particleCount: 864 },
      advance: vi.fn(),
      snapshot: () => defaultDocument(),
    },
  });
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('expires transient confirmations after four seconds but never times out an error', () => {
  vi.useFakeTimers();
  const app = setup();
  app.status('First', { transient: true });
  vi.advanceTimersByTime(3999);
  expect(app.el.statusLine.textContent).toBe('First');
  app.status('Second', { transient: true });
  vi.advanceTimersByTime(1);
  expect(app.el.statusLine.textContent).toBe('Second');
  vi.advanceTimersByTime(3999);
  expect(app.el.statusLine.textContent).toBe('');

  app.status('Third', { transient: true });
  app.status('Invalid document.');
  vi.advanceTimersByTime(20000);
  expect(app.el.statusLine.textContent).toBe('Invalid document.');
  app.status('Copy this configuration link');
  vi.advanceTimersByTime(20000);
  expect(app.el.statusLine.textContent).toBe('Copy this configuration link');
});

it('releases the feedback timer on destroy', () => {
  vi.useFakeTimers();
  const app = setup();
  Object.assign(app, {
    finishEdit: vi.fn(),
    abort: new AbortController(),
    capture: { destroy: vi.fn() },
    viewport: { destroy: vi.fn() },
    controls: { destroy: vi.fn() },
  });
  app.status('Saved', { transient: true });
  expect(vi.getTimerCount()).toBe(1);
  app.destroy();
  expect(vi.getTimerCount()).toBe(0);
  vi.advanceTimersByTime(4000);
  expect(app.el.statusLine.textContent).toBe('Saved');
  app.status('Late feedback', { transient: true });
  expect(app.el.statusLine.textContent).toBe('Saved');
  expect(vi.getTimerCount()).toBe(0);
});

it('updates the budget announcement only on threshold transitions, not each spawn or fade', () => {
  const app = setup();
  const { parameters } = defaultDocument();
  Object.assign(parameters, { numPoints: 240, maxRings: 20, circleInterval: 0.3 });
  const scene = (app.artwork.scene = new Scene(parameters, 'experimental'));
  const messages = [];
  app.el.budgetNotice = {
    set textContent(value) {
      messages.push(value);
    },
  };
  app.updateBudget();
  const counts = new Set();
  for (let i = 0; i < 300; i++) {
    scene.advance(1 / 60);
    counts.add(scene.particleCount);
    app.updateBudget();
  }
  expect(counts.size).toBeGreaterThan(1);
  const warning = 'More than 4,000 particles · rendering may slow down';
  expect(messages).toEqual([warning]);
  app.artwork.scene = { particleCount: 4000 };
  app.updateBudget();
  app.artwork.scene.particleCount = 3950;
  app.updateBudget();
  app.artwork.scene.particleCount = 4001;
  app.updateBudget();
  expect(messages).toEqual([warning, '', warning]);
});

it('keeps the storage warning independent of action feedback until persistence recovers', () => {
  vi.useFakeTimers();
  const app = setup();
  let blocked = true;
  vi.stubGlobal('localStorage', {
    setItem() {
      if (blocked) throw new Error('Storage blocked');
    },
  });
  app.persist();
  expect(app.dirty).toBe(true);
  const warning = app.el.storageNotice.textContent;
  expect(warning).toContain('cannot save');
  app.status('Form reset', { transient: true });
  vi.advanceTimersByTime(4000);
  expect(app.el.statusLine.textContent).toBe('');
  expect(app.el.storageNotice.textContent).toBe(warning);
  blocked = false;
  app.persist();
  expect(app.dirty).toBe(false);
  expect(app.el.storageNotice.textContent).toBe('');
});

it('shows the actual paused population and resets each performance sample on resume or enable', () => {
  const app = setup();
  app.preferences.diagnostics = true;
  app.paintDiagnostics(true);
  expect(app.el.diagnostics).toEqual({ hidden: false, textContent: 'Paused · 864 particles' });
  app.artwork.scene.particleCount = 720;
  app.paintDiagnostics();
  expect(app.el.diagnostics.textContent).toBe('Paused · 720 particles');
  app.animation.running = true;
  app.paintDiagnostics(true);
  expect(app.el.diagnostics.textContent).toBe('Measuring… · 720 particles');
  for (let i = 0; i < 4; i++) app.advance(0.1, 0.25);
  expect(app.el.diagnostics.textContent).toBe('4 FPS · 720 particles');
  app.advance(0.1, 0.25);
  app.preferences.diagnostics = false;
  app.paintDiagnostics(true);
  expect(app.el.diagnostics.hidden).toBe(true);
  app.preferences.diagnostics = true;
  app.paintDiagnostics(true);
  expect(app.fpsFrames).toBe(0);
  expect(app.fpsElapsed).toBe(0);
  expect(app.el.diagnostics.textContent).toBe('Measuring… · 720 particles');
});

it('excludes background-tab time and the first resumed RAF gap from performance samples', () => {
  const app = setup();
  app.preferences.diagnostics = true;
  app.animation.running = true;
  app.finishEdit = vi.fn();
  app.paintDiagnostics(true);
  app.advance(0.1, 0.25);
  app.doc.hidden = true;
  app.visibilityChanged();
  expect(app.finishEdit).toHaveBeenCalledOnce();
  app.advance(0.1, 20);
  expect(app.fpsFrames).toBe(1);
  app.doc.hidden = false;
  app.visibilityChanged();
  expect(app.el.diagnostics.textContent).toBe('Measuring… · 864 particles');
  app.advance(0.1, 30);
  expect(app.fpsFrames).toBe(0);
  expect(app.fpsElapsed).toBe(0);
  for (let i = 0; i < 4; i++) app.advance(0.1, 0.25);
  expect(app.el.diagnostics.textContent).toBe('4 FPS · 864 particles');
  expect(app.artwork.advance).toHaveBeenCalledTimes(7);
});
