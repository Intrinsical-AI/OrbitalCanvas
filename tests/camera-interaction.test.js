import { afterEach, expect, it, vi } from 'vitest';
import { CameraInteraction } from '../src/ui/camera-interaction.js';
import { Editor } from '../src/model/editor.js';
import { defaultDocument } from '../src/model/document.js';

function emit(target, type, fields = {}) {
  const event = new Event(type, { cancelable: true });
  Object.assign(event, fields);
  target.dispatchEvent(event);
  return event;
}

class Canvas extends EventTarget {
  captures = new Set();
  clientHeight = 480;
  focus() {}
  setPointerCapture(id) {
    this.captures.add(id);
  }
  hasPointerCapture(id) {
    return this.captures.has(id);
  }
  releasePointerCapture(id) {
    if (this.captures.delete(id)) emit(this, 'lostpointercapture', { pointerId: id });
  }
}

function setup() {
  vi.stubGlobal('window', new EventTarget());
  const editor = new Editor(defaultDocument());
  const canvas = new Canvas();
  const persist = vi.fn();
  const listeners = [];
  const app = {
    editor,
    doc: new EventTarget(),
    el: { canvas },
    get document() {
      return editor.document;
    },
    on(target, type, handler, options) {
      listeners.push({ target, type, handler });
      target.addEventListener(type, handler, options);
    },
    begin: vi.fn((label) => editor.begin(label)),
    commit: vi.fn(() => {
      const entry = editor.commit();
      if (entry) persist(structuredClone(editor.document));
      return entry;
    }),
    cancelEdit: vi.fn(() => editor.cancel()),
    edit: vi.fn((patch) => editor.edit(patch)),
    recenter: vi.fn(),
  };
  const interaction = new CameraInteraction(app);
  const pointer = (type, pointerId, x = 0, y = 0) =>
    emit(canvas, type, { pointerId, button: 0, clientX: x, clientY: y });
  const keydown = (key, code = key, repeat = false) =>
    interaction.keydown({ key, code, repeat, target: canvas, preventDefault: vi.fn() });
  const keyup = (key, code = key) => emit(app.doc, 'keyup', { key, code });
  return { app, editor, canvas, interaction, persist, listeners, pointer, keydown, keyup };
}

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('groups a wheel burst until 250 ms of inactivity and persists only at the end', () => {
  vi.useFakeTimers();
  const { app, editor, canvas, interaction, persist } = setup();
  for (let i = 0; i < 3; i++) {
    const event = emit(canvas, 'wheel', { deltaY: 40 });
    expect(event.defaultPrevented).toBe(true);
    if (i < 2) vi.advanceTimersByTime(100);
  }
  expect(interaction.active).toBe(true);
  expect(editor.past).toHaveLength(0);
  expect(persist).not.toHaveBeenCalled();
  expect(app.edit).toHaveBeenCalledTimes(3);
  vi.advanceTimersByTime(249);
  expect(persist).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(interaction.active).toBe(false);
  expect(editor.past).toHaveLength(1);
  expect(persist).toHaveBeenCalledTimes(1);
  editor.undo();
  expect(editor.document.camera.zoom).toBe(1);
});

it('makes wheel zoom proportional to total displacement, not event count', () => {
  vi.useFakeTimers();
  const zoom = (deltas, deltaMode = 0) => {
    const { editor, canvas, persist } = setup();
    for (const deltaY of deltas) emit(canvas, 'wheel', { deltaY, deltaMode });
    expect(persist).not.toHaveBeenCalled();
    vi.advanceTimersByTime(250);
    expect(editor.past).toHaveLength(1);
    expect(persist).toHaveBeenCalledOnce();
    return editor.document.camera.zoom;
  };
  const single = zoom([-60]);
  expect(single).toBeGreaterThan(1);
  expect(single).toBeLessThan(3);
  expect(zoom(Array(30).fill(-2))).toBeCloseTo(single, 12);
  expect(zoom([60])).toBeCloseTo(1 / single, 12);
  expect(zoom([100])).toBeCloseTo(1 / 1.08, 12);
  expect(zoom([3], 1)).toBeCloseTo(zoom([48]), 12);
  expect(zoom([0.1], 2)).toBeCloseTo(zoom([48]), 12);
});

it('ignores zero and non-finite wheel deltas and bounds extreme zoom', () => {
  vi.useFakeTimers();
  const { editor, canvas, interaction, persist } = setup();
  for (const deltaY of [0, NaN, Infinity, -Infinity]) {
    expect(emit(canvas, 'wheel', { deltaY, deltaMode: 0 }).defaultPrevented).toBe(false);
  }
  expect(interaction.active).toBe(false);
  expect(persist).not.toHaveBeenCalled();
  emit(canvas, 'wheel', { deltaY: -Number.MAX_VALUE, deltaMode: 0 });
  expect(editor.document.camera.zoom).toBe(3);
  emit(canvas, 'wheel', { deltaY: Number.MAX_VALUE, deltaMode: 0 });
  expect(editor.document.camera.zoom).toBe(0.25);
  vi.advanceTimersByTime(250);
  expect(persist).toHaveBeenCalledOnce();
  editor.document.view = '2d';
  expect(emit(canvas, 'wheel', { deltaY: -60, deltaMode: 0 }).defaultPrevented).toBe(false);
  expect(interaction.active).toBe(false);
  expect(editor.document.camera.zoom).toBe(0.25);
});

it('groups repeated keyboard movement until every held camera key is released', () => {
  const { editor, interaction, persist, keydown, keyup } = setup();
  const before = structuredClone(editor.document.camera);
  expect(keydown('ArrowRight')).toBe(true);
  keydown('ArrowRight', 'ArrowRight', true);
  keydown('ArrowUp');
  keyup('ArrowRight');
  expect(interaction.active).toBe(true);
  expect(persist).not.toHaveBeenCalled();
  keyup('Shift', 'ShiftLeft');
  expect(interaction.active).toBe(true);
  keyup('ArrowUp');
  expect(interaction.active).toBe(false);
  expect(editor.past).toHaveLength(1);
  expect(persist).toHaveBeenCalledTimes(1);
  editor.undo();
  expect(structuredClone(editor.document.camera)).toEqual(before);
});

it('ends shifted zoom when the physical key is released after Shift', () => {
  const { editor, interaction, persist, keydown, keyup } = setup();
  keydown('+', 'Equal');
  keyup('Shift', 'ShiftLeft');
  expect(interaction.active).toBe(true);
  keyup('=', 'Equal');
  expect(interaction.active).toBe(false);
  expect(editor.pending).toBeNull();
  expect(editor.past).toHaveLength(1);
  expect(persist).toHaveBeenCalledTimes(1);
});

it('pointer cancellation restores the live gesture start without adding history', () => {
  const { app, editor, canvas, interaction, pointer } = setup();
  editor.document.camera.yaw += 1.2;
  const before = structuredClone(editor.document.camera);
  pointer('pointerdown', 1, 20, 30);
  pointer('pointermove', 1, 60, 90);
  expect(editor.document.camera.yaw).not.toBe(before.yaw);
  pointer('pointercancel', 2);
  expect(interaction.active).toBe(true);
  expect(canvas.hasPointerCapture(1)).toBe(true);
  pointer('pointercancel', 1);
  expect(structuredClone(editor.document.camera)).toEqual(before);
  expect(editor.pending).toBeNull();
  expect(editor.past).toHaveLength(0);
  expect(interaction.active).toBe(false);
  expect(canvas.captures.size).toBe(0);
  expect(app.cancelEdit).toHaveBeenCalledTimes(1);
});

it('continues a pinch as an orbit from the remaining pointer without a jump', () => {
  const { app, editor, canvas, interaction, persist, pointer } = setup();
  const before = structuredClone(editor.document.camera);
  pointer('pointerdown', 1, 0, 0);
  pointer('pointerdown', 2, 100, 0);
  pointer('pointermove', 2, 200, 0);
  expect(editor.document.camera.zoom).toBe(2);
  expect(editor.document.camera.yaw).toBe(before.yaw);
  pointer('pointerup', 2, 200, 0);
  expect(interaction.active).toBe(true);
  expect(persist).not.toHaveBeenCalled();
  pointer('pointermove', 1, 10, 20);
  expect(editor.document.camera.yaw).toBeCloseTo(before.yaw + 0.05, 12);
  expect(editor.document.camera.pitch).toBeCloseTo(before.pitch + 0.1, 12);
  expect(editor.document.camera.zoom).toBe(2);
  pointer('pointerup', 1, 10, 20);
  expect(editor.past).toHaveLength(1);
  expect(persist).toHaveBeenCalledTimes(1);
  expect(canvas.captures.size).toBe(0);
  expect(app.cancelEdit).not.toHaveBeenCalled();
});

it('finishes the camera edit and releases captures before a separate action begins', () => {
  const { app, editor, canvas, interaction, persist, pointer } = setup();
  pointer('pointerdown', 1, 0, 0);
  pointer('pointermove', 1, 20, 30);
  pointer('pointerdown', 2, 100, 0);
  const pose = structuredClone(editor.document.camera);
  interaction.finish();
  expect(canvas.captures.size).toBe(0);
  expect(interaction.active).toBe(false);
  expect(app.cancelEdit).not.toHaveBeenCalled();
  expect(persist).toHaveBeenCalledTimes(1);
  app.begin('size');
  app.edit({ parameters: { size: 5 } });
  app.commit();
  pointer('pointermove', 1, 500, 500);
  pointer('pointerup', 1);
  interaction.finish();
  expect(structuredClone(editor.document.camera)).toEqual(pose);
  expect(editor.past).toHaveLength(2);
  expect(persist).toHaveBeenCalledTimes(2);
  editor.undo();
  expect(editor.document.parameters.size).toBe(3);
  expect(structuredClone(editor.document.camera)).toEqual(pose);
  editor.undo();
  expect(structuredClone(editor.document.camera)).toEqual(defaultDocument().camera);
});

it('canvas blur commits a keyboard gesture once even when keyup arrives later', () => {
  const { app, editor, canvas, interaction, persist, keydown, keyup } = setup();
  keydown('ArrowRight');
  emit(canvas, 'blur');
  expect(interaction.active).toBe(false);
  expect(editor.past).toHaveLength(1);
  expect(persist).toHaveBeenCalledTimes(1);
  keyup('ArrowRight');
  expect(persist).toHaveBeenCalledTimes(1);
  expect(app.cancelEdit).not.toHaveBeenCalled();
});

it('window blur commits a pointer gesture and releases its capture', () => {
  const { editor, canvas, interaction, persist, pointer } = setup();
  pointer('pointerdown', 1, 10, 20);
  pointer('pointermove', 1, 30, 40);
  emit(globalThis.window, 'blur');
  expect(interaction.active).toBe(false);
  expect(canvas.captures.size).toBe(0);
  expect(editor.past).toHaveLength(1);
  expect(persist).toHaveBeenCalledTimes(1);
});

it('unexpected loss of pointer capture cancels the gesture without retaining its edit', () => {
  const { app, editor, canvas, interaction, pointer } = setup();
  const before = structuredClone(editor.document.camera);
  pointer('pointerdown', 1, 10, 20);
  pointer('pointermove', 1, 30, 40);
  canvas.releasePointerCapture(1);
  expect(interaction.active).toBe(false);
  expect(structuredClone(editor.document.camera)).toEqual(before);
  expect(editor.past).toHaveLength(0);
  expect(app.cancelEdit).toHaveBeenCalledTimes(1);
});

it('switching from wheel to pointer closes the first edit and cancels its idle timer', () => {
  vi.useFakeTimers();
  const { editor, canvas, interaction, persist, pointer } = setup();
  emit(canvas, 'wheel', { deltaY: 40 });
  pointer('pointerdown', 1, 10, 20);
  expect(editor.past).toHaveLength(1);
  expect(persist).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(1000);
  expect(interaction.active).toBe(true);
  expect(persist).toHaveBeenCalledTimes(1);
  pointer('pointermove', 1, 30, 40);
  pointer('pointerup', 1);
  expect(editor.past).toHaveLength(2);
  expect(persist).toHaveBeenCalledTimes(2);
});

it.each(['pointer', 'wheel'])(
  'commits a numeric field on focus before starting the first %s gesture',
  (mode) => {
    vi.useFakeTimers();
    const { app, editor, canvas, interaction, persist, pointer } = setup();
    const before = structuredClone(editor.document.camera);
    const focus = vi.spyOn(canvas, 'focus').mockImplementationOnce(() => {
      // The previous number field's blur runs App.changeParameter before canvas interaction.
      interaction.finish();
      app.commit();
      app.begin('Particle size');
      app.edit({ parameters: { size: 5 } });
      app.commit();
    });
    if (mode === 'pointer') {
      pointer('pointerdown', 1, 10, 20);
      expect(canvas.hasPointerCapture(1)).toBe(true);
      pointer('pointermove', 1, 30, 40);
    } else emit(canvas, 'wheel', { deltaY: 40 });
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(interaction.active).toBe(true);
    expect(editor.document.parameters.size).toBe(5);
    expect(editor.past).toHaveLength(1);
    expect(persist).toHaveBeenCalledTimes(1);
    if (mode === 'pointer') {
      expect(editor.document.camera.yaw).toBeCloseTo(before.yaw + 0.1, 12);
      pointer('pointerup', 1, 30, 40);
    } else {
      expect(editor.document.camera.zoom).toBeLessThan(before.zoom);
      vi.advanceTimersByTime(250);
    }
    expect(interaction.active).toBe(false);
    expect(editor.past).toHaveLength(2);
    expect(persist).toHaveBeenCalledTimes(2);
    editor.undo();
    expect(structuredClone(editor.document.camera)).toEqual(before);
    expect(editor.document.parameters.size).toBe(5);
    editor.undo();
    expect(editor.document.parameters.size).toBe(3);
  }
);

it('includes the release position in one undoable drag and does not apply a cancelled release', () => {
  const { editor, pointer, persist } = setup();
  const yaw = editor.document.camera.yaw;
  pointer('pointerdown', 1, 200, 200);
  pointer('pointermove', 1, 210, 200);
  pointer('pointerup', 1, 240, 200);
  expect(editor.document.camera.yaw).toBeCloseTo(yaw + 0.2, 12);
  expect(persist).toHaveBeenCalledOnce();
  editor.undo();
  expect(editor.document.camera.yaw).toBe(yaw);
  pointer('pointerdown', 1, 200, 200);
  pointer('pointercancel', 1, 240, 200);
  expect(editor.document.camera.yaw).toBe(yaw);
  expect(persist).toHaveBeenCalledOnce();
});

it('applies the last pinch delta without jumping when the remaining pointer resumes dragging', () => {
  const { editor, pointer, persist } = setup();
  const { yaw, zoom } = editor.document.camera;
  pointer('pointerdown', 1, 100, 100);
  pointer('pointerdown', 2, 200, 100);
  pointer('pointerup', 2, 250, 100);
  expect(editor.document.camera.zoom).toBeCloseTo(zoom * 1.5, 12);
  expect(persist).not.toHaveBeenCalled();
  pointer('pointerup', 1, 110, 100);
  expect(editor.document.camera.yaw).toBeCloseTo(yaw + 0.05, 12);
  expect(persist).toHaveBeenCalledOnce();
});

it('leaves modified wheel gestures for the browser', () => {
  const { editor, canvas, interaction, persist } = setup();
  const before = structuredClone(editor.document.camera);
  for (const modifier of ['altKey', 'ctrlKey', 'metaKey', 'shiftKey']) {
    const event = emit(canvas, 'wheel', { deltaY: 40, [modifier]: true });
    expect(event.defaultPrevented).toBe(false);
  }
  expect(interaction.active).toBe(false);
  expect(editor.document.camera).toEqual(before);
  expect(persist).not.toHaveBeenCalled();
});
