import { afterEach, expect, it, vi } from 'vitest';
import { App } from '../src/ui/app.js';
import { handleKeydown } from '../src/ui/keyboard.js';
import { CaptureController } from '../src/ui/capture-controller.js';
import { Scene } from '../src/core/scene.js';
import { defaultDocument } from '../src/model/document.js';
import { Editor } from '../src/model/editor.js';
import { PRESETS } from '../src/model/parameters.js';
import { Artwork } from '../src/view/artwork.js';

function setup() {
  return Object.assign(Object.create(App.prototype), {
    el: {
      budgetNotice: { textContent: '' },
      statusLine: { textContent: '' },
      storageNotice: { textContent: '' },
      diagnostics: { textContent: '', hidden: true },
      shortcuts: { open: false },
    },
    storageBase: null,
    destroyed: false,
    sharing: { invalidate: vi.fn(), clear: vi.fn() },
    statusTimer: null,
    doc: { hidden: false },
    preferences: { diagnostics: false },
    animation: { running: false, destroy: vi.fn() },
    cameraInteraction: { active: false },
    artwork: {
      scene: { particleCount: 864 },
      advance: vi.fn(),
    },
  });
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function editingApp(doc = defaultDocument()) {
  const app = setup();
  app.animation.invalidate = vi.fn();
  app.editor = new Editor(doc);
  app.artwork = new Artwork(doc, null, { width: 800, height: 600, dpr: 1 });
  app.paintHistory = vi.fn();
  app.status = vi.fn();
  app.describeCamera = vi.fn();
  app.persist = vi.fn();
  vi.stubGlobal('location', { hash: '' });
  return app;
}

it('reschedules spawns on interval edits and undo without touching paused trails', () => {
  const app = editingApp();
  const { scene } = app.artwork;
  const original = app.document.parameters.circleInterval;
  scene.advance(0.1);
  app.action('timing', { parameters: { circleInterval: 1.7, speed: 1.5 } });
  expect(scene.nextSpawnAt).toBeCloseTo(scene.time + 1.7);
  app.undo();
  expect(scene.nextSpawnAt).toBeCloseTo(scene.time + original);
  expect(app.animation.invalidate.mock.calls).toEqual([
    [{ sync: true, repaint: false }],
    [{ sync: true, repaint: false }],
  ]);
  app.action('timing and size', { parameters: { circleInterval: 1.3, size: 5 } });
  expect(scene.nextSpawnAt).toBeCloseTo(scene.time + 1.3);
  expect(app.animation.invalidate).toHaveBeenLastCalledWith({ clear: true, sync: true });
});

it('restarts each preset or reset exactly once and only updates history for real edits', () => {
  const doc = defaultDocument();
  doc.parameters.spawnMode = 'static';
  doc.rangeMode = 'experimental';
  doc.view = '2d';
  const app = editingApp(doc);
  const { scene } = app.artwork;
  const restart = vi.spyOn(scene, 'restart');
  const update = vi.spyOn(scene, 'update');
  app.applyPreset(PRESETS[1]);
  expect(restart).toHaveBeenCalledOnce();
  expect(update).not.toHaveBeenCalled();
  expect(app.artwork.projector.id).toBe('2d');
  expect(scene.rangeMode).toBe('experimental');
  expect(app.document.parameters.spawnMode).toBe('generative');
  scene.advance(0.1);
  app.applyPreset(PRESETS[1]);
  expect(restart).toHaveBeenCalledTimes(2);
  expect(scene.time).toBe(0);
  expect(app.paintHistory).toHaveBeenCalledOnce();
  expect(app.persist).toHaveBeenCalledOnce();
  expect(app.editor.past).toHaveLength(1);

  app.begin('size');
  app.edit({ parameters: { size: 5 } });
  app.cancelEdit();
  expect(app.paintHistory).toHaveBeenCalledOnce();
  app.undo();
  expect(app.document.parameters.spawnMode).toBe('static');
  expect(app.paintHistory).toHaveBeenCalledTimes(2);
  restart.mockClear();
  app.action('Reset document', defaultDocument(), { restart: true });
  expect(restart).toHaveBeenCalledOnce();
  expect(scene.rangeMode).toBe('safe');
  expect(app.artwork.projector.id).toBe('3d');
  expect(app.paintHistory).toHaveBeenCalledTimes(3);
  expect(app.editor.future).toHaveLength(0);
});

it('syncs motion controls without repainting and clears only discontinuous or paused edits', () => {
  const app = setup();
  app.animation.invalidate = vi.fn();
  app.artwork.update = vi.fn().mockReturnValue(false);
  const motion = [
    { group: 'parameters', key: 'speed' },
    { group: 'parameters', key: 'fadeDuration' },
    { group: 'camera', key: 'autoOrbit' },
  ];
  app.apply(motion);
  app.animation.running = true;
  app.apply(motion);
  expect(app.artwork.update).not.toHaveBeenCalled();

  app.apply([{ group: 'parameters', key: 'trailHalfLife' }]);
  app.apply([{ group: 'camera', key: 'zoom' }]);
  app.apply([{ group: 'camera', key: 'freeYaw' }]);
  app.apply([{ group: null, key: 'view' }]);
  app.artwork.update.mockReturnValueOnce(true);
  app.apply([{ group: 'parameters', key: 'ringCount' }]);
  app.animation.running = false;
  app.apply([{ group: 'parameters', key: 'size' }]);
  expect(app.animation.invalidate.mock.calls).toEqual([
    [{ sync: true, repaint: false }],
    [{ sync: true, repaint: false }],
    [{ clear: false, sync: true }],
    [{ clear: false, sync: false }],
    [{ clear: false, sync: false }],
    [{ clear: true, sync: true }],
    [{ clear: true, sync: true }],
    [{ clear: true, sync: true }],
  ]);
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
    panels: { destroy: vi.fn() },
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

it('describes the committed 3D camera without narrating animation frames', () => {
  const app = setup();
  const doc = defaultDocument();
  app.editor = { document: doc };
  app.paintHistory = vi.fn();
  app.persist = vi.fn();
  app.el.cameraSummary = { textContent: '', hidden: false };
  vi.stubGlobal('location', { hash: '' });
  Object.assign(doc.camera, { yaw: Math.PI / 2, pitch: 0, zoom: 1.25, autoOrbit: true });
  app.describeCamera();
  const summary = app.el.cameraSummary;
  const initial = summary.textContent;
  expect(initial).toContain('Auto-orbit on. Last camera setting. Yaw 90°, pitch 0°, zoom 1.25×');
  expect(initial).toContain('Arrow keys');
  doc.camera.yaw = Math.PI;
  app.advance(1 / 60, 1 / 60);
  expect(summary.textContent).toBe(initial);
  app.changed([{ group: 'camera', key: 'yaw' }]);
  expect(summary.textContent).toContain('Yaw 180°');
  doc.view = '2d';
  app.changed([{ group: null, key: 'view' }]);
  expect(summary.hidden).toBe(true);
  doc.view = '3d';
  doc.camera.autoOrbit = false;
  app.changed([{ group: null, key: 'view' }]);
  expect(summary.hidden).toBe(false);
  expect(summary.textContent).toContain('Auto-orbit off');
});

it('leaves Escape to the current composition or a control that consumed it', () => {
  const app = setup();
  app.panels = { state: 'edit', close: vi.fn() };
  app.capture = { exporting: false };
  app.el.captureDialog = { open: false };
  app.el.moreMenu = { open: false };
  const event = { key: 'Escape', preventDefault: vi.fn() };
  handleKeydown(app, { ...event, isComposing: true });
  handleKeydown(app, { ...event, defaultPrevented: true });
  expect(app.panels.close).not.toHaveBeenCalled();
  expect(event.preventDefault).not.toHaveBeenCalled();
  handleKeydown(app, event);
  expect(app.panels.close).toHaveBeenCalledOnce();
  expect(event.preventDefault).toHaveBeenCalledOnce();
});

it('preserves capture errors on resize and refreshes validation when options change', () => {
  const options = { format: 'share', resolution: 'screen', duration: 6, fps: 30 };
  let error = '';
  const announce = vi.fn((message) => (error = message));
  const capture = Object.assign(Object.create(CaptureController.prototype), {
    el: {
      captureType: { value: 'video' },
      videoSettings: {},
      captureError: {
        get textContent() {
          return error;
        },
        set textContent(message) {
          announce(message);
        },
      },
      captureSummary: {},
      capturePreviewNote: {},
      exportButton: {},
      durationInput: { value: '0' },
      durationUnit: { value: 'seconds' },
      shorterDuration: {},
      longerDuration: {},
      durationChoices: {},
      copyRenderJob: {},
      resolutionInput: { value: options.resolution },
      fpsInput: { value: String(options.fps) },
      videoFormatInput: { value: options.format },
      captureDialog: { open: true },
    },
    session: { png: { width: 800, height: 600 } },
    job: null,
    preferences: { capture: options },
    callbacks: { savePreferences: vi.fn() },
    renderPreview: vi.fn(),
  });
  capture.prepare();
  expect(error).toContain('frames');
  expect(capture.el.exportButton.disabled).toBe(true);
  capture.refresh('resize');
  capture.refresh('resize');
  expect(announce).toHaveBeenCalledOnce();
  capture.el.durationInput.value = '6';
  capture.refresh();
  expect(error).toBe('');
  expect(capture.el.exportButton.disabled).toBe(false);
  expect(announce).toHaveBeenCalledTimes(2);

  capture.el.captureError.textContent = 'Export cancelled.';
  capture.refresh('resize');
  expect(error).toBe('Export cancelled.');
  expect(announce).toHaveBeenCalledTimes(3);
  capture.renderPreview.mockClear();
  capture.el.durationInput.value = '';
  capture.refresh('input');
  expect(capture.el.exportButton.disabled).toBe(true);
  expect(capture.el.durationInput.ariaInvalid).toBe('true');
  capture.el.durationInput.value = '7';
  capture.refresh('input');
  expect(error).toBe('');
  expect(capture.el.exportButton.disabled).toBe(false);
  expect(capture.el.durationInput.ariaInvalid).toBe('false');
  expect(capture.renderPreview).not.toHaveBeenCalled();
  capture.refresh('resize');
  expect(capture.callbacks.savePreferences).not.toHaveBeenCalled();
  expect(capture.preferences.capture.duration).toBe(6);
  capture.refresh('change');
  expect(capture.callbacks.savePreferences).toHaveBeenCalledOnce();
  expect(capture.preferences.capture.duration).toBe(7);
  capture.el.fpsInput.value = '60';
  capture.refresh('change');
  expect(capture.renderPreview).toHaveBeenCalledOnce();
  capture.el.resolutionInput.value = 'portrait';
  capture.refresh('change');
  expect(capture.renderPreview).toHaveBeenLastCalledWith({ width: 1080, height: 1920 }, 'portrait');
  capture.el.fpsInput.value = '120';
  capture.refresh('change');
  expect(capture.el.exportButton.disabled).toBe(true);
  expect(capture.el.copyRenderJob.disabled).toBe(false);
  expect(capture.renderJob).toMatchObject({ width: 1080, height: 1920, fps: 120, frameCount: 840 });
});

it.each(['video output', 'new capture session', 'a more recent PNG request'])(
  'keeps delayed PNG feedback out of %s',
  (target) => {
    const capture = Object.assign(Object.create(CaptureController.prototype), {
      el: {
        captureDialog: { open: true },
        captureType: { value: 'png' },
        captureError: { textContent: '' },
        exportStatus: { textContent: '' },
      },
      session: {},
      callbacks: { status: vi.fn() },
    });
    const canvas = { toBlob: vi.fn() };
    capture.savePng(canvas);
    if (target === 'video output') capture.el.captureType.value = 'video';
    else if (target === 'new capture session') capture.session = {};
    else capture.savePng(canvas);
    capture.el.exportStatus.textContent = 'Current status';
    canvas.toBlob.mock.calls[0][0](null);
    expect(capture.el.captureError.textContent).toBe('');
    expect(capture.el.exportStatus.textContent).toBe('Current status');
    expect(capture.callbacks.status).not.toHaveBeenCalled();
  }
);

it('reports a delayed PNG error in the editor after closing Capture', () => {
  const capture = Object.assign(Object.create(CaptureController.prototype), {
    el: {
      captureDialog: { open: false },
      capturePreview: { style: {} },
      renderJobStatus: {},
      renderJobFallback: {},
      renderJobText: {},
    },
    session: { wasRunning: true },
    callbacks: { close: vi.fn(), status: vi.fn() },
  });
  const canvas = { toBlob: vi.fn() };
  capture.savePng(canvas);
  capture.finishSession();
  canvas.toBlob.mock.calls[0][0](null);
  expect(capture.callbacks.close).toHaveBeenCalledWith(true);
  expect(capture.callbacks.status).toHaveBeenCalledWith('PNG could not be created. Try again.', {
    transient: false,
  });
});

it('keeps the storage warning independent of action feedback until persistence recovers', () => {
  vi.useFakeTimers();
  const app = setup();
  app.editor = new Editor(defaultDocument());
  let blocked = true;
  vi.stubGlobal('localStorage', {
    getItem() {
      return null;
    },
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

it('leaves Space for native scrolling when focus is on the inspector body', () => {
  const panelBody = { closest: () => null };
  const app = {
    el: { panelBody, captureDialog: { open: false }, shortcuts: { open: false } },
    start: vi.fn(),
    cameraInteraction: { keydown: () => false },
    preferences: { shortcuts: true },
    shortcuts: {},
  };
  const event = { key: ' ', target: panelBody, preventDefault: vi.fn() };
  handleKeydown(app, event);
  expect(event.preventDefault).not.toHaveBeenCalled();
  expect(app.start).not.toHaveBeenCalled();

  handleKeydown(app, { ...event, target: { closest: () => null } });
  expect(event.preventDefault).toHaveBeenCalledOnce();
  expect(app.start).toHaveBeenCalledOnce();
});

it('copies the exact render job and retires a fallback for an earlier capture', async () => {
  const renderJob = {
    width: 800,
    height: 600,
    fps: 30,
    frameCount: 31,
    document: defaultDocument(),
  };
  const el = {
    copyRenderJob: {},
    renderJobStatus: {},
    renderJobFallback: {},
    renderJobText: {
      select: vi.fn(),
      focus: vi.fn(),
    },
  };
  const capture = Object.assign(Object.create(CaptureController.prototype), {
    el,
    renderJob,
    callbacks: { clearShare: vi.fn() },
    job: null,
  });
  const clipboard = { writeText: vi.fn().mockResolvedValue(undefined) };
  vi.stubGlobal('navigator', { clipboard });
  vi.stubGlobal('document', { activeElement: el.copyRenderJob });
  await capture.copyRenderJob();
  expect(JSON.parse(clipboard.writeText.mock.calls[0][0])).toEqual(renderJob);
  expect(el.renderJobStatus.textContent).toBe('Render job copied');
  expect(el.renderJobFallback.hidden).toBe(true);

  let reject;
  clipboard.writeText.mockImplementation(() => new Promise((_, no) => (reject = no)));
  const retired = capture.copyRenderJob();
  capture.clearRenderJobFeedback();
  reject(new Error('Permission denied'));
  await retired;
  expect(el.renderJobFallback.hidden).toBe(true);
  expect(el.renderJobText.focus).not.toHaveBeenCalled();

  clipboard.writeText.mockRejectedValue(new Error('Permission denied'));
  await capture.copyRenderJob();
  expect(el.renderJobFallback.hidden).toBe(false);
  expect(JSON.parse(el.renderJobText.value)).toEqual(renderJob);
  expect(el.renderJobText.focus).toHaveBeenCalledOnce();
});

it('keeps unsaved changes and restores the current URL if navigation would lose them', () => {
  const app = editingApp();
  Object.assign(app, {
    documentHash: '#v=2&numPoints=40',
    dirty: true,
    pressedKeys: new Set(),
    controls: { retireRangeDrag: vi.fn() },
    capture: { exporting: false },
  });
  app.el.captureNavigation = {};
  app.el.editPage = { contains: () => false };
  const url = new URL('https://example.test/#v=2&numPoints=24');
  vi.stubGlobal('location', url);
  const replaceState = vi.fn();
  vi.stubGlobal('window', { history: { replaceState } });
  const before = app.document;
  expect(app.followHash()).toBe(false);
  expect(app.dirty).toBe(true);
  expect(app.document).toBe(before);
  expect(replaceState.mock.calls[0][2].hash).toBe('#v=2&numPoints=40');
});
