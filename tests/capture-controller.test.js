import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CaptureController } from '../src/ui/capture-controller.js';
import { EditorState } from '../src/ui/editor-state.js';
import { defaultDocument } from '../src/ui/permalink.js';

const mocks = vi.hoisted(() => ({
  store: vi.fn(),
  record: vi.fn(),
  cancel: vi.fn(),
  recorder: vi.fn(),
  download: vi.fn(),
  scene: vi.fn(),
}));
vi.mock('../src/ui/permalink.js', async (original) => ({
  ...(await original()),
  storePreferences: mocks.store,
}));
vi.mock('../src/ui/capture.js', async (original) => ({
  ...(await original()),
  CaptureScene: class {
    constructor(_document, canvas) {
      mocks.scene(_document, canvas);
      this.canvas = canvas;
    }
  },
}));
vi.mock('../src/ui/recorder.js', () => ({
  Recorder: class {
    constructor(...args) {
      mocks.recorder(...args);
    }
    record = mocks.record;
    cancel = mocks.cancel;
  },
  download: mocks.download,
  timestamp: () => '2026-11-15T20-00-00',
}));

class Element extends EventTarget {
  constructor(value = '') {
    super();
    this.value = value;
    this.textContent = '';
    this.hidden = false;
    this.disabled = false;
    this.open = false;
    this.width = 320;
    this.height = 240;
    this.style = {};
    this.context = { drawImage: vi.fn() };
    this.focus = vi.fn();
    this.getContext = vi.fn(() => this.context);
    this.getBoundingClientRect = vi.fn(() => {
      const [width, height] = (this.style.aspectRatio || '4 / 3').split(' / ').map(Number);
      return { width: 320, height: Math.min(240, (320 * height) / width) };
    });
    this.toBlob = vi.fn((callback) => callback(new Blob(['png'], { type: 'image/png' })));
    this.showModal = vi.fn(() => {
      this.open = true;
    });
    this.close = vi.fn(() => {
      this.open = false;
      this.dispatchEvent(new Event('close'));
    });
  }
}

function setup(running = true) {
  const ids = [
    'canvas',
    'captureButton',
    'captureClose',
    'videoSettings',
    'capturePreview',
    'captureSummary',
    'captureError',
    'capturePreviewNote',
    'recordingIndicator',
    'exportButton',
    'cancelExportButton',
    'captureProgress',
    'captureDialog',
  ];
  const el = Object.fromEntries(ids.map((id) => [id, new Element()]));
  Object.assign(el, {
    captureType: new Element('video'),
    videoFormatInput: new Element('share'),
    resolutionInput: new Element('screen'),
    durationInput: new Element('6'),
    fpsInput: new Element('30'),
  });
  el.cancelExportButton.hidden = el.captureProgress.hidden = true;
  const fields = [
    el.captureClose,
    el.captureType,
    el.videoFormatInput,
    el.resolutionInput,
    el.durationInput,
    el.fpsInput,
    el.exportButton,
    el.cancelExportButton,
  ];
  el.captureDialog.querySelectorAll = () => fields;
  const doc = new EventTarget();
  doc.defaultView = new EventTarget();
  doc.createElement = vi.fn(() => new Element());
  const editor = new EditorState(defaultDocument());
  const app = {
    el,
    doc,
    editor,
    running,
    destroyed: false,
    viewport: { frame: { x: 10, y: 20, width: 320, height: 240 }, dpr: 1 },
    preferences: { capture: { format: 'share', resolution: 'screen', duration: 6, fps: 30 } },
    cameraInteraction: { finish: vi.fn() },
    flushDraw: vi.fn(),
    commit: vi.fn(() => editor.commit()),
    stop: vi.fn(() => {
      app.running = false;
    }),
    start: vi.fn(() => {
      app.running = true;
    }),
    status: vi.fn(),
    hideShareLink: vi.fn(),
    on: (target, type, listener, options) => target.addEventListener(type, listener, options),
  };
  const controller = new CaptureController(app);
  controller.bind();
  return { app, el, controller, editor };
}

beforeEach(() => {
  for (const fn of Object.values(mocks)) fn.mockReset();
  mocks.record.mockResolvedValue({ filename: 'clip.mp4', strategy: 'webcodecs:avc' });
});

describe('capture dialog lifetime', () => {
  it.each([true, false])('restores prior playing=%s when snapshot allocation fails', (running) => {
    const { app, el, controller } = setup(running);
    app.doc.createElement.mockImplementationOnce(() => ({ getContext: () => null }));
    controller.open();
    expect(app.status).toHaveBeenCalledWith('Could not create the PNG canvas.');
    expect(el.captureDialog.showModal).not.toHaveBeenCalled();
    expect(app.running).toBe(running);
    expect(app.start).toHaveBeenCalledTimes(running ? 1 : 0);
    expect(controller.pngFrame).toBeNull();
    expect(controller.document).toBeNull();
    expect(app.hideShareLink).toHaveBeenCalledOnce();
  });
  it.each([true, false])('restores prior playing=%s when opening preview fails', (running) => {
    const { app, el, controller } = setup(running);
    el.capturePreview.getContext.mockReturnValue(null);
    controller.open();
    expect(app.status).toHaveBeenCalledWith('Could not create the capture preview.');
    expect(el.captureDialog.showModal).toHaveBeenCalledOnce();
    expect(el.captureDialog.open).toBe(false);
    expect(app.running).toBe(running);
    expect(app.start).toHaveBeenCalledTimes(running ? 1 : 0);
    expect(controller.previewScene).toBeNull();
    expect(controller.spec).toBeNull();
    expect(el.capturePreview.width).toBe(1);
    expect(el.capturePreview.height).toBe(1);
  });
  it.each([true, false])('closing releases buffers and restores prior playing=%s', (running) => {
    const { app, el, controller } = setup(running);
    controller.open();
    expect(el.captureDialog.open).toBe(true);
    expect(app.running).toBe(false);
    expect(controller.pngFrame).not.toBeNull();
    expect(controller.previewScene).not.toBeNull();
    el.captureDialog.close();
    for (const key of ['pngFrame', 'previewScene', 'document', 'spec'])
      expect(controller[key]).toBeNull();
    expect(el.capturePreview.width).toBe(1);
    expect(el.capturePreview.height).toBe(1);
    expect(app.hideShareLink).toHaveBeenCalledOnce();
    expect(app.running).toBe(running);
    expect(app.start).toHaveBeenCalledTimes(running ? 1 : 0);
    expect(el.captureButton.focus).toHaveBeenCalledOnce();
  });
  it('reports preparation failures without entering export or resuming the paused editor', async () => {
    const { app, el, controller } = setup(true);
    controller.open();
    el.capturePreview.getContext.mockReturnValue(null);
    await controller.export();
    expect(el.captureError.textContent).toBe('Could not create the capture preview.');
    expect(controller.exporting).toBe(false);
    expect(controller.recorder).toBeNull();
    expect(el.exportButton.disabled).toBe(false);
    expect(el.cancelExportButton.hidden).toBe(true);
    expect(el.captureProgress.hidden).toBe(true);
    expect(mocks.recorder).not.toHaveBeenCalled();
    expect(app.running).toBe(false);
    expect(app.start).not.toHaveBeenCalled();
    expect(el.captureDialog.open).toBe(true);
  });
  it('displays finalization separately from frame encoding', async () => {
    const { el, controller } = setup();
    controller.open();
    mocks.record.mockImplementation(async () => {
      const onState = mocks.recorder.mock.calls.at(-1)[1];
      onState({ recording: true, fallback: false, progress: 1, phase: 'finalizing' });
      expect(el.recordingIndicator.textContent).toBe('100% · Finalizing video');
      onState({ recording: true, fallback: true, progress: 0.5, phase: 'encoding' });
      expect(el.recordingIndicator.textContent).toBe('50% · Real-time capture; frames may vary');
      return { filename: 'clip.mp4' };
    });
    await controller.export();
    expect(el.recordingIndicator.textContent).toBe('Saved clip.mp4');
  });
  it('destroying an active export cancels it without restarting or restoring focus', async () => {
    let reject;
    mocks.record.mockImplementation(
      () =>
        new Promise((_resolve, no) => {
          reject = no;
        })
    );
    mocks.cancel.mockImplementation(() => reject(new DOMException('Cancelled', 'AbortError')));
    const { app, el, controller } = setup(true);
    controller.open();
    const pending = controller.export();
    expect(controller.exporting).toBe(true);
    expect(el.exportButton.disabled).toBe(true);
    app.destroyed = true;
    controller.destroy();
    el.captureDialog.close();
    await pending;
    expect(mocks.cancel).toHaveBeenCalledOnce();
    expect(controller.exporting).toBe(false);
    expect(controller.recorder).toBeNull();
    expect(controller.document).toBeNull();
    expect(app.running).toBe(false);
    expect(app.start).not.toHaveBeenCalled();
    expect(el.captureButton.focus).not.toHaveBeenCalled();
    expect(mocks.download).not.toHaveBeenCalled();
    expect(el.capturePreview.width).toBe(1);
    expect(el.capturePreview.height).toBe(1);
  });
  it.each([true, false])(
    'releases resources if showing the dialog fails, playing=%s',
    (running) => {
      const { app, el, controller } = setup(running);
      el.captureDialog.showModal.mockImplementation(() => {
        throw new Error('Could not open capture.');
      });
      controller.open();
      expect(app.status).toHaveBeenCalledWith('Could not open capture.');
      expect(app.running).toBe(running);
      expect(app.start).toHaveBeenCalledTimes(running ? 1 : 0);
      expect(controller.pngFrame).toBeNull();
      expect(el.capturePreview.width).toBe(1);
      expect(el.capturePreview.height).toBe(1);
    }
  );
  it('rebuilds a closed preview using visible layout and flushes pending artwork first', () => {
    const { app, el, controller } = setup();
    el.capturePreview.getBoundingClientRect.mockImplementation(() => {
      expect(el.captureDialog.open).toBe(true);
      return { width: 160, height: 120 };
    });
    controller.open();
    expect(app.flushDraw).toHaveBeenCalledOnce();
    expect(app.flushDraw.mock.invocationCallOrder[0]).toBeLessThan(
      app.doc.createElement.mock.invocationCallOrder[0]
    );
    expect(el.capturePreview.width).toBe(160);
    expect(el.capturePreview.height).toBe(120);
    el.captureDialog.close();
    controller.open();
    expect(mocks.scene).toHaveBeenCalledTimes(2);
    expect(el.capturePreview.width).toBe(160);
    expect(el.capturePreview.height).toBe(120);
  });
  it('releases a failed preview and can regenerate it on the next settings change', () => {
    const { el, controller } = setup();
    controller.open();
    el.capturePreview.getContext.mockReturnValueOnce(null);
    controller.refresh();
    expect(el.captureError.textContent).toBe('Could not create the capture preview.');
    expect(el.capturePreview.width).toBe(1);
    expect(el.capturePreview.height).toBe(1);
    expect(controller.previewScene).toBeNull();
    controller.refresh();
    expect(el.captureError.textContent).toBe('');
    expect(el.capturePreview.width).toBe(320);
    expect(el.capturePreview.height).toBe(240);
    expect(mocks.scene).toHaveBeenCalledTimes(2);
  });
  it('cancels an export while preserving the open preview, then releases it on close', async () => {
    let reject;
    mocks.record.mockImplementation(
      () =>
        new Promise((_resolve, no) => {
          reject = no;
        })
    );
    mocks.cancel.mockImplementation(() => reject(new DOMException('Cancelled', 'AbortError')));
    const { el, controller } = setup();
    controller.open();
    const pending = controller.export();
    controller.cancel();
    await pending;
    expect(el.captureError.textContent).toBe('Export cancelled.');
    expect(el.captureDialog.open).toBe(true);
    expect(el.capturePreview.width).toBe(320);
    el.captureDialog.close();
    expect(el.capturePreview.width).toBe(1);
    expect(el.capturePreview.height).toBe(1);
  });
});

it('uses one display-sized video canvas while retaining exact PNG and export dimensions', async () => {
  const { app, el, controller } = setup();
  app.viewport.frame = { x: 10, y: 20, width: 1920, height: 1080 };
  app.viewport.dpr = 2;
  app.preferences.capture.resolution = 'landscape';
  controller.open();
  expect(controller.pngFrame).toMatchObject({ width: 3840, height: 2160 });
  expect(el.capturePreview).toMatchObject({ width: 640, height: 360 });
  expect(controller.previewScene.canvas).toBe(el.capturePreview);
  expect(app.doc.createElement).toHaveBeenCalledTimes(1);
  expect(el.capturePreview.context.drawImage).not.toHaveBeenCalled();
  await controller.export();
  expect(mocks.recorder.mock.calls[0][0]).toMatchObject({ width: 1920, height: 1080 });
  expect(mocks.record).toHaveBeenCalledWith(
    expect.objectContaining({ spec: expect.objectContaining({ width: 1920, height: 1080 }) })
  );
  el.captureType.value = 'png';
  controller.refresh();
  expect(el.capturePreview.context.drawImage).toHaveBeenCalledWith(
    controller.pngFrame,
    0,
    0,
    640,
    360
  );
  const png = controller.pngFrame;
  await controller.export();
  expect(png.toBlob).toHaveBeenCalledOnce();
  expect(png).toMatchObject({ width: 3840, height: 2160 });
});

it('fits portrait previews inside the visible height without changing output dimensions', () => {
  const { app, el, controller } = setup();
  app.viewport.dpr = 2;
  app.preferences.capture.resolution = 'portrait';
  controller.open();
  expect(el.capturePreview).toMatchObject({ width: 270, height: 480 });
  expect(controller.spec).toMatchObject({ width: 1080, height: 1920 });
});

it('avoids redrawing unchanged previews and redraws after switching capture types', () => {
  const { el, controller } = setup();
  controller.open();
  for (const [input, value] of [
    [el.durationInput, '9'],
    [el.fpsInput, '60'],
    [el.videoFormatInput, 'auto'],
  ]) {
    input.value = value;
    controller.refresh();
  }
  expect(mocks.scene).toHaveBeenCalledOnce();
  expect(el.capturePreview.context.drawImage).not.toHaveBeenCalled();
  el.captureType.value = 'png';
  controller.refresh();
  controller.refresh();
  expect(el.capturePreview.context.drawImage).toHaveBeenCalledOnce();
  el.captureType.value = 'video';
  controller.refresh();
  expect(mocks.scene).toHaveBeenCalledTimes(2);
});

it('resizes an open preview with its display and leaves active exports alone', () => {
  const { app, el, controller } = setup();
  controller.open();
  el.capturePreview.getBoundingClientRect.mockReturnValue({ width: 160, height: 120 });
  app.doc.defaultView.dispatchEvent(new Event('resize'));
  expect(el.capturePreview).toMatchObject({ width: 160, height: 120 });
  expect(controller.spec).toMatchObject({ width: 320, height: 240 });
  controller.exporting = true;
  el.capturePreview.getBoundingClientRect.mockReturnValue({ width: 80, height: 60 });
  app.doc.defaultView.dispatchEvent(new Event('resize'));
  expect(el.capturePreview).toMatchObject({ width: 160, height: 120 });
  controller.exporting = false;
  el.captureDialog.close();
  app.doc.defaultView.dispatchEvent(new Event('resize'));
  expect(el.capturePreview).toMatchObject({ width: 1, height: 1 });
});

it('capture choices remain outside document history and persist only when changed', () => {
  const { app, el, controller, editor } = setup();
  editor.begin('size');
  editor.document.parameters.size = 5;
  editor.apply();
  editor.commit();
  const before = editor.liveDocument();
  controller.open();
  expect(mocks.store).not.toHaveBeenCalled();
  el.durationInput.value = '9';
  el.durationInput.dispatchEvent(new Event('change'));
  expect(app.preferences.capture.duration).toBe(9);
  expect(mocks.store).toHaveBeenCalledOnce();
  expect(mocks.store).toHaveBeenCalledWith(app.preferences);
  el.durationInput.dispatchEvent(new Event('change'));
  controller.prepare();
  expect(mocks.store).toHaveBeenCalledOnce();
  expect(editor.history.past).toHaveLength(1);
  expect(editor.history.pending).toBeNull();
  expect(editor.liveDocument()).toEqual(before);
  editor.undo();
  expect(editor.document.parameters.size).not.toBe(5);
  expect(app.preferences.capture.duration).toBe(9);
});
