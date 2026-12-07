import {
  FORMATS,
  RESOLUTIONS,
  FPS_OPTIONS,
  MAX_DURATION,
  captureSize,
  captureLimit,
  validateCaptureSpec,
} from '../capture/spec.js';
import { Artwork } from '../view/artwork.js';
import { currentDpr } from '../view/viewport.js';
import { runVideoExport } from '../capture/run.js';
import { download } from './download.js';

const FORMAT_LABELS = {
  share: 'MP4 · H.264 for sharing',
  auto: 'Automatic · other codecs allowed',
};
const SIZE_LABELS = {
  landscape: 'landscape',
  square: 'square',
  feed: '4:5 feed',
  portrait: 'Reels, Stories, Status',
};

function fillOptions(select, values, label) {
  select.replaceChildren(...values.map((value) => new Option(label(value), String(value))));
}
function copyCanvas(source) {
  const canvas = document.createElement('canvas');
  canvas.width = source.width;
  canvas.height = source.height;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('Could not create the PNG canvas.');
  ctx.drawImage(source, 0, 0);
  return canvas;
}

/** Owns only the capture session and its dialog, never the live artwork or its clock. */
export class CaptureController {
  constructor(el, on, preferences, callbacks) {
    this.el = el;
    this.preferences = preferences;
    this.callbacks = callbacks;
    this.session = null;
    this.job = null;
    this.destroyed = false;
    fillOptions(el.videoFormatInput, FORMATS, (value) => FORMAT_LABELS[value]);
    fillOptions(el.resolutionInput, Object.keys(RESOLUTIONS), (value) =>
      value === 'screen' ? 'Screen' : RESOLUTIONS[value].join(' × ') + ' · ' + SIZE_LABELS[value]
    );
    fillOptions(el.fpsInput, FPS_OPTIONS, String);
    el.durationInput.min = '1';
    el.durationInput.max = String(MAX_DURATION);
    el.durationInput.step = '1';
    this.bind(on);
  }
  get exporting() {
    return this.job !== null;
  }
  savePng(canvas) {
    const session = this.session;
    const report = (message, failed = false) => {
      if (this.destroyed) return;
      if (session && this.session === session && this.el.captureDialog.open) {
        this.el.captureError.textContent = failed ? message : '';
        this.el.exportStatus.textContent = failed ? '' : message;
      } else this.callbacks.status(message, { transient: !failed });
    };
    try {
      canvas.toBlob((blob) => {
        if (this.destroyed) return;
        try {
          if (!blob) throw new Error('PNG could not be created. Try again.');
          download(blob, 'png');
          report('PNG saved');
        } catch (error) {
          report(error.message, true);
        }
      }, 'image/png');
    } catch (error) {
      report(error.message, true);
    }
  }
  open(document, canvas, wasRunning) {
    const e = this.el;
    if (e.captureDialog.open) return;
    this.session = { document, png: copyCanvas(canvas), wasRunning };
    try {
      const saved = this.preferences.capture;
      e.resolutionInput.value = saved.resolution;
      e.videoFormatInput.value = saved.format;
      e.durationInput.value = String(saved.duration);
      e.fpsInput.value = String(saved.fps);
      e.captureError.textContent = e.exportStatus.textContent = '';
      e.captureDialog.showModal();
      this.prepare();
    } catch (error) {
      this.release();
      if (e.captureDialog.open) e.captureDialog.close();
      throw error;
    }
  }
  options() {
    const e = this.el;
    return {
      format: e.videoFormatInput.value,
      resolution: e.resolutionInput.value,
      duration: Number(e.durationInput.value),
      fps: Number(e.fpsInput.value),
    };
  }
  renderPreview(size, video) {
    const canvas = this.el.capturePreview;
    canvas.style.aspectRatio = size.width + ' / ' + size.height;
    const rect = canvas.getBoundingClientRect();
    const dpr = currentDpr();
    const scale = Math.min(1, (rect.width * dpr) / size.width, (rect.height * dpr) / size.height);
    const width = Math.max(1, Math.floor(size.width * scale));
    const height = Math.max(1, Math.floor(size.height * scale));
    const kind = video ? 'video' : 'png';
    if (canvas.width === width && canvas.height === height && this.previewKind === kind) return;
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) throw new Error('Could not create the capture preview.');
    if (video)
      new Artwork(structuredClone(this.session.document), context, { width, height, dpr: 1 }).paint(
        0,
        true
      );
    else context.drawImage(this.session.png, 0, 0, width, height);
    this.previewKind = kind;
  }
  prepare() {
    const e = this.el;
    const video = e.captureType.value === 'video';
    e.videoSettings.hidden = !video;
    e.exportButton.textContent = video ? 'Export video' : 'Save PNG';
    e.captureError.textContent = '';
    this.spec = null;
    let size = this.session.png;
    if (video) {
      const options = this.options();
      size = captureSize(options.resolution, size);
      const limit = captureLimit(size, options.fps);
      e.durationInput.max = String(limit);
      try {
        this.spec = validateCaptureSpec({ ...options, ...size });
      } catch (error) {
        e.captureError.textContent = error.message;
      }
      e.captureSummary.textContent = `${size.width} × ${size.height} · up to ${limit} s at ${options.fps} FPS`;
      e.capturePreviewNote.textContent = 'Reproducible restart · complete ring set · frame zero';
      if (
        this.spec &&
        Object.keys(options).some((key) => options[key] !== this.preferences.capture[key])
      ) {
        this.preferences.capture = options;
        this.callbacks.savePreferences();
      }
    } else {
      e.captureSummary.textContent = `${size.width} × ${size.height} · native PNG`;
      e.capturePreviewNote.textContent = 'Exact current frame · includes accumulated trails';
    }
    e.exportButton.disabled = video && !this.spec;
    this.renderPreview(size, video);
  }
  refresh() {
    if (!this.session || this.exporting || !this.el.captureDialog.open) return;
    try {
      this.prepare();
    } catch (error) {
      this.releasePreview();
      this.spec = null;
      this.el.exportButton.disabled = true;
      this.el.captureError.textContent = error.message;
    }
  }
  async export() {
    if (this.job || !this.session) return;
    const e = this.el;
    if (e.captureType.value === 'png') {
      this.savePng(this.session.png);
      return;
    }
    this.refresh();
    if (!this.spec) return;
    this.callbacks.beforeVideoExport();
    const job = new AbortController();
    this.job = job;
    e.captureProgress.hidden = false;
    e.captureProgress.value = 0;
    e.cancelExportButton.hidden = false;
    e.exportStatus.textContent = 'Preparing video';
    const locked = [...e.captureDialog.querySelectorAll('button,input,select')].filter(
      (element) => element !== e.cancelExportButton
    );
    const disabled = locked.map((element) => element.disabled);
    locked.forEach((element) => {
      element.disabled = true;
    });
    e.cancelExportButton.focus();
    try {
      const result = await runVideoExport(
        { spec: this.spec, document: this.session.document },
        job.signal,
        (state) => {
          if (this.destroyed || job.signal.aborted) return;
          if (state.type === 'progress') {
            e.captureProgress.value = state.progress;
            e.exportStatus.textContent = Math.round(state.progress * 100) + '% · Encoding video';
          } else if (state.phase === 'finalizing') {
            e.captureProgress.value = 1;
            e.exportStatus.textContent = '100% · Finalizing video';
          } else
            e.exportStatus.textContent =
              state.phase === 'encoding' ? 'Encoding video' : 'Preparing video';
        }
      );
      if (!this.destroyed && !job.signal.aborted)
        e.exportStatus.textContent =
          'Saved ' +
          download(new Blob([result.buffer], { type: result.mimeType }), result.extension);
    } catch (error) {
      if (!this.destroyed) {
        e.captureError.textContent =
          error.name === 'AbortError' ? 'Export cancelled.' : error.message;
        e.exportStatus.textContent = '';
      }
    } finally {
      this.job = null;
      if (!this.destroyed) {
        locked.forEach((element, i) => {
          element.disabled = disabled[i];
        });
        e.cancelExportButton.hidden = true;
        e.captureProgress.hidden = true;
        e.exportButton.focus();
      }
    }
  }
  cancel() {
    this.job?.abort();
  }
  releasePreview() {
    const canvas = this.el.capturePreview;
    this.previewKind = null;
    canvas.width = canvas.height = 1;
    canvas.style.aspectRatio = '';
  }
  release() {
    this.session = null;
    this.spec = null;
    this.releasePreview();
  }
  finishSession() {
    const session = this.session;
    if (!session) return;
    this.release();
    if (!this.destroyed) this.callbacks.close(session.wasRunning);
  }
  close() {
    if (this.exporting) return;
    this.el.captureDialog.close();
    this.finishSession();
  }
  bind(on) {
    const e = this.el;
    on(e.captureClose, 'click', () => this.close());
    on(e.captureDialog, 'cancel', (event) => {
      event.preventDefault();
      if (this.exporting) this.cancel();
      else this.close();
    });
    on(e.captureDialog, 'close', () => {
      if (!e.captureDialog.open) this.finishSession();
    });
    on(e.exportButton, 'click', () => this.export());
    on(e.cancelExportButton, 'click', () => this.cancel());
    for (const input of [
      e.captureType,
      e.videoFormatInput,
      e.resolutionInput,
      e.durationInput,
      e.fpsInput,
    ])
      on(input, 'change', () => {
        if (this.exporting || !this.session) return;
        e.exportStatus.textContent = '';
        this.refresh();
      });
    on(window, 'resize', () => this.refresh());
  }
  destroy() {
    this.destroyed = true;
    this.cancel();
    this.release();
    if (this.el.captureDialog.open) this.el.captureDialog.close();
  }
}
