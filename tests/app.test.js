import { readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { App } from '../src/ui/app.js';
import { EditorState } from '../src/ui/editor-state.js';
import { defaultDocument, DOCUMENT_KEY, PREFERENCES_KEY } from '../src/ui/permalink.js';
import { PRESETS } from '../src/core/config.js';
import { PARTICLE_BUDGET, Scene } from '../src/core/scene.js';
import { createProjector } from '../src/view/projectors.js';

function setup() {
  const app = Object.create(App.prototype);
  const frames = new Map();
  let frameId = 0;
  vi.stubGlobal(
    'requestAnimationFrame',
    vi.fn((callback) => {
      frames.set(++frameId, callback);
      return frameId;
    })
  );
  vi.stubGlobal(
    'cancelAnimationFrame',
    vi.fn((id) => frames.delete(id))
  );
  const link = { hidden: false };
  const location = new URL('https://example.test/editor/#v=2');
  vi.stubGlobal('location', location);
  vi.stubGlobal('window', {
    history: {
      replaceState: vi.fn((_state, _title, url) => {
        location.href = url.href;
      }),
    },
  });
  const storage = { setItem: vi.fn() };
  vi.stubGlobal('localStorage', storage);
  Object.assign(app, {
    editor: new EditorState(defaultDocument()),
    scene: new Scene(),
    preferences: { capture: { format: 'auto', duration: 12, fps: 60, resolution: 'square' } },
    cameraInteraction: { finish: vi.fn() },
    doc: { getElementById: () => link },
    sync: vi.fn(),
    draw: vi.fn(),
    paintHistory: vi.fn(),
    status: vi.fn(),
    dirty: false,
    running: false,
    drawRaf: null,
    pendingDraw: false,
    pendingClear: false,
    pendingSync: false,
    controls: {},
  });
  app.projector = createProjector(app.document.view, app.camera);
  const paint = (now = 1000 / 60) => {
    const pending = [...frames];
    for (const [id, callback] of pending) {
      frames.delete(id);
      callback(now);
    }
  };
  return { app, storage, link, location, frames, paint };
}

afterEach(() => vi.unstubAllGlobals());

it('invalidates the shared link on input but stores only when the gesture is committed', () => {
  const { app, storage, link, location } = setup();
  app.changeParameter('numPoints', 80);
  app.changeParameter('numPoints', 90);
  expect(location.hash).toBe('');
  expect(link.hidden).toBe(true);
  expect(storage.setItem).not.toHaveBeenCalled();
  expect(app.history.past).toHaveLength(0);
  app.commit();
  expect(app.history.past).toHaveLength(1);
  expect(storage.setItem).toHaveBeenCalledOnce();
  expect(storage.setItem).toHaveBeenCalledWith(DOCUMENT_KEY, expect.any(String));
  expect(JSON.parse(storage.setItem.mock.calls[0][1]).parameters.numPoints).toBe(90);
  expect(storage.setItem).not.toHaveBeenCalledWith(PREFERENCES_KEY, expect.anything());
});

it('persists the live camera without adding automatic motion to history', () => {
  const { app, storage } = setup();
  app.changeParameter('size', 4);
  app.camera.update(10, true);
  const yaw = app.camera.yaw;
  app.commit();
  expect(JSON.parse(storage.setItem.mock.calls[0][1]).camera.yaw).toBeCloseTo(yaw, 12);
  expect(app.history.past[0].changes.map(({ path }) => path)).toEqual([['parameters', 'size']]);
  app.undo();
  expect(app.camera.yaw).toBeCloseTo(yaw, 12);
  expect(app.document.parameters.size).toBe(3);
  expect(app.preferences.capture.duration).toBe(12);
});

it('keeps the live camera when toggling automatic motion through an application action', () => {
  const { app } = setup();
  app.camera.update(10, true);
  const camera = app.camera;
  const yaw = camera.yaw;
  app.action('camera motion', () => {
    app.document.camera.autoOrbit = false;
  });
  expect(app.camera).toBe(camera);
  expect(app.camera.yaw).toBeCloseTo(yaw, 12);
  app.undo();
  expect(app.document.camera.autoOrbit).toBe(true);
  expect(app.camera.yaw).toBeCloseTo(yaw, 12);
});

it('announces failed persistence once, then retries the unsaved document', () => {
  const { app, storage } = setup();
  storage.setItem.mockImplementationOnce(() => {
    throw new Error('Storage blocked');
  });
  app.changeParameter('size', 4, true);
  expect(app.dirty).toBe(true);
  expect(app.status).toHaveBeenCalledOnce();
  app.commit();
  expect(app.dirty).toBe(false);
  expect(storage.setItem).toHaveBeenCalledTimes(2);
  expect(app.status).toHaveBeenCalledOnce();
});

it('persists a pending edit when Redo commits it and discards the old future', () => {
  const { app, storage } = setup();
  app.changeParameter('size', 4, true);
  app.undo();
  storage.setItem.mockClear();
  app.changeParameter('size', 5);
  app.undo(true);
  expect(app.document.parameters.size).toBe(5);
  expect(app.history.pending).toBeNull();
  expect(app.history.future).toHaveLength(0);
  expect(storage.setItem).toHaveBeenCalledOnce();
  expect(JSON.parse(storage.setItem.mock.calls[0][1]).parameters.size).toBe(5);
  expect(app.dirty).toBe(false);
});

// Exercise the actual HTML command wiring without starting a renderer or browser.
function bindCommands(app, created = []) {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const element = (tagName) => {
    const node = { tagName, append() {}, dataset: {}, children: [], open: false };
    created.push(node);
    return node;
  };
  app.el = Object.fromEntries([...html.matchAll(/id="([^"]+)"/g)].map(([, id]) => [id, element()]));
  const commands = [...html.matchAll(/<button\b([^>]+)>/g)].flatMap(([, attributes]) => {
    const action = attributes.match(/data-action="([^"]+)"/)?.[1];
    if (!action) return [];
    const id = attributes.match(/id="([^"]+)"/)?.[1];
    return [Object.assign(app.el[id] ?? element(), { dataset: { action } })];
  });
  app.el.viewToggle.children = ['2d', '3d'].map((value) => ({ dataset: { value } }));
  app.doc.querySelectorAll = () => commands;
  app.doc.createElement = element;
  app.capture = { bind: vi.fn() };
  app.cameraInteraction.keydown = () => false;
  app.preferences.shortcuts = true;
  app.variation = vi.fn();
  const clicks = new Map();
  app.on = (target, type, handler) => {
    expect(handler).toBeTypeOf('function');
    if (type === 'click') clicks.set(target, handler);
  };
  app.bind();
  return (action) => clicks.get(commands.find((button) => button.dataset.action === action))();
}

it('lazy-loads preset previews, which start inside the hidden inspector', () => {
  const { app } = setup();
  const created = [];
  bindCommands(app, created);
  const images = created.filter((node) => node.tagName === 'img');
  expect(images).toHaveLength(PRESETS.length);
  for (const image of images) expect(image).toMatchObject({ loading: 'lazy', decoding: 'async' });
});

it('writes the particle budget notice only when the count changes', () => {
  const { app } = setup();
  const writes = [];
  app.el = {
    budgetNotice: {
      set hidden(value) {
        writes.push(['hidden', value]);
      },
      set textContent(value) {
        writes.push(['text', value]);
      },
    },
  };
  app.updateBudget();
  app.updateBudget();
  expect(writes).toEqual([['hidden', true]]);
  writes.length = 0;
  app.scene.config.numPoints = PARTICLE_BUDGET;
  app.updateBudget();
  app.updateBudget();
  const count = app.scene.particleCount;
  expect(count).toBeGreaterThan(PARTICLE_BUDGET);
  expect(writes).toEqual([
    ['hidden', false],
    ['text', count + ' particles · rendering may slow down'],
  ]);
});

it('wires HTML buttons and keyboard shortcuts to the same editor commands', () => {
  const { app } = setup();
  const click = bindCommands(app);
  const event = { key: 'R', target: { closest: () => null }, preventDefault: vi.fn() };
  click('variation');
  app.keydown(event);
  expect(app.variation).toHaveBeenCalledTimes(2);
  expect(event.preventDefault).toHaveBeenCalledOnce();
  app.keydown({ ...event, key: '2' });
  expect(app.document.view).toBe('2d');
  click('undo');
  expect(app.document.view).toBe('3d');
  click('redo');
  expect(app.document.view).toBe('2d');
});

it('preserves typing, modified keys, held keys and the shortcut preference', () => {
  const { app } = setup();
  bindCommands(app);
  const event = { key: 'r', target: { closest: () => null }, preventDefault: vi.fn() };
  for (const blocked of [
    { ctrlKey: true },
    { metaKey: true },
    { altKey: true },
    { repeat: true },
    { isComposing: true },
    { target: { closest: () => ({}) } },
  ])
    app.keydown({ ...event, ...blocked });
  app.preferences.shortcuts = false;
  app.keydown(event);
  expect(app.variation).not.toHaveBeenCalled();
  expect(event.preventDefault).not.toHaveBeenCalled();
});

it('coalesces paused edits while applying scene and history changes synchronously', () => {
  const { app, storage, frames, paint } = setup();
  for (let value = 73; value <= 128; value++) app.changeParameter('numPoints', value);
  expect(app.scene.config.numPoints).toBe(128);
  expect(app.controls.document).toBe(app.document);
  expect(app.history.pending).not.toBeNull();
  expect(app.draw).not.toHaveBeenCalled();
  expect(app.sync).not.toHaveBeenCalled();
  expect(frames.size).toBe(1);
  app.commit();
  expect(app.history.past).toHaveLength(1);
  expect(storage.setItem).toHaveBeenCalledOnce();
  paint();
  expect(app.sync).toHaveBeenCalledOnce();
  expect(app.draw).toHaveBeenCalledExactlyOnceWith(0, true);
  expect(frames.size).toBe(0);
  app.flushDraw();
  expect(app.draw).toHaveBeenCalledOnce();
});

it('combines camera and parameter updates with the next running animation frame', () => {
  const { app, frames } = setup();
  app.running = true;
  app.updateBudget = vi.fn();
  app.changeParameter('size', 4);
  app.requestDraw({ clear: true });
  expect(frames.size).toBe(0);
  app.advance(1 / 60);
  expect(app.scene.time).toBeCloseTo(1 / 60, 12);
  expect(app.sync).toHaveBeenCalledOnce();
  expect(app.draw).toHaveBeenCalledExactlyOnceWith(1 / 60, true);
  app.advance(1 / 60);
  expect(app.sync).toHaveBeenCalledOnce();
  expect(app.draw).toHaveBeenLastCalledWith(1 / 60, false);
});

it('flushes the final undo or cancelled edit before a snapshot without advancing time', () => {
  const { app, frames, paint } = setup();
  app.changeParameter('size', 4, true);
  app.undo();
  const time = app.scene.time;
  app.flushDraw();
  expect(app.scene.config.size).toBe(3);
  expect(app.scene.time).toBe(time);
  expect(app.draw).toHaveBeenCalledExactlyOnceWith(0, true);
  expect(frames.size).toBe(0);
  paint();
  expect(app.draw).toHaveBeenCalledOnce();
  app.changeParameter('size', 5);
  app.cancelEdit();
  app.flushDraw();
  expect(app.scene.config.size).toBe(3);
  expect(app.history.pending).toBeNull();
  expect(app.history.past).toHaveLength(0);
  expect(app.draw).toHaveBeenCalledTimes(2);
});

it('moves queued paused painting to the animation loop and paints a pending edit on stop', () => {
  const { app, frames, paint } = setup();
  app.el = { captureDialog: { open: false } };
  app.paintPlay = vi.fn();
  app.updateBudget = vi.fn();
  app.changeParameter('size', 4);
  app.start();
  expect(frames.size).toBe(1);
  paint(app.lastTime + 16);
  expect(app.draw).toHaveBeenCalledOnce();
  expect(app.sync).toHaveBeenCalledOnce();
  app.changeParameter('size', 5);
  app.stop();
  expect(frames.size).toBe(1);
  paint();
  expect(app.draw).toHaveBeenCalledTimes(2);
  expect(app.sync).toHaveBeenCalledTimes(2);
  expect(frames.size).toBe(0);
});

it('discards queued paints on destroy and ignores late paint callbacks', () => {
  const { app, frames } = setup();
  app.el = { captureDialog: { open: false }, shortcuts: { open: false } };
  app.paintPlay = vi.fn();
  app.capture = { destroy: vi.fn() };
  app.abort = { abort: vi.fn() };
  app.viewport = { destroy: vi.fn() };
  app.controls.destroy = vi.fn();
  app.changeParameter('size', 4);
  const late = [...frames.values()][0];
  app.destroy();
  expect(frames.size).toBe(0);
  expect(app.pendingDraw).toBe(false);
  late();
  app.requestDraw({ clear: true, sync: true });
  app.flushDraw();
  expect(app.draw).not.toHaveBeenCalled();
  expect(app.sync).not.toHaveBeenCalled();
});
