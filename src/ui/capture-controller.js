import {
  FORMATS,
  RESOLUTIONS,
  FPS_OPTIONS,
  captureSize,
  recommendedDuration,
  framesFromSeconds,
  validFrameCount,
  validateCaptureSpec,
} from '../capture/spec.js';
import { Artwork } from '../view/artwork.js';
import { currentDpr } from '../view/viewport.js';
import { runVideoExport } from '../capture/run.js';
import { download } from './download.js';
import { cancelNumberEdit, readNumber, setProperty, setText } from './dom.js';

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
    this.bind(on);
  }
  get exporting() {
    return this.job !== null;
  }
  invalidatePng() {
    this.pngGeneration = Symbol();
  }
  savePng(canvas) {
    const session = this.session;
    const generation = this.pngGeneration;
    const request = (this.pngRequest = Symbol());
    const e = this.el;
    const report = (message, failed = false) => {
      if (this.destroyed || this.pngRequest !== request) return;
      if (!e.captureDialog.open) {
        this.callbacks.status(message, { transient: !failed });
      } else if (session && this.session === session && e.captureType.value === 'png') {
        setText(e.captureError, failed ? message : '');
        setText(e.exportStatus, failed ? '' : message);
      }
    };
    try {
      canvas.toBlob((blob) => {
        if (this.destroyed || generation !== this.pngGeneration) return;
        try {
          if (!blob) throw new Error('PNG could not be created. Try again.');
          report('Download started: ' + download(blob, 'png'));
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
    this.pngRequest = null;
    this.clearRenderJobFeedback();
    try {
      const saved = this.preferences.capture;
      e.resolutionInput.value = saved.resolution;
      e.videoFormatInput.value = saved.format;
      e.fpsInput.value = String(saved.fps);
      if (Number.isInteger(saved.duration)) this.setDuration('seconds', saved.duration);
      else this.setDuration('frames', framesFromSeconds(saved.duration, saved.fps));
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
    const fps = Number(e.fpsInput.value);
    const duration = readNumber(e.durationInput);
    return {
      format: e.videoFormatInput.value,
      resolution: e.resolutionInput.value,
      frameCount: e.durationUnit.value === 'frames' ? duration : framesFromSeconds(duration, fps),
      fps,
    };
  }
  setDuration(unit, value) {
    const { durationInput, durationUnit, durationLabel } = this.el;
    const frames = unit === 'frames';
    durationUnit.value = unit;
    setText(durationLabel, frames ? 'Duration (frames)' : 'Duration (s)');
    durationInput.step = frames ? '1' : 'any';
    durationInput.min = frames ? '1' : '0';
    durationInput.inputMode = frames ? 'numeric' : 'decimal';
    if (Number.isFinite(value)) durationInput.value = String(value);
  }
  switchDurationUnit() {
    const { durationInput, durationUnit, fpsInput } = this.el;
    const value = readNumber(durationInput);
    const fps = Number(fpsInput.value);
    if (durationUnit.value === 'seconds') this.setDuration('seconds', value / fps);
    else {
      const count = framesFromSeconds(value, fps);
      if (Number.isFinite(value) && !validFrameCount(count)) this.setDuration('seconds');
      else this.setDuration('frames', count);
    }
  }
  showFrameChoices(fps, show) {
    const e = this.el;
    const frames = show ? readNumber(e.durationInput) * fps : NaN;
    const update = (button, count) => {
      const valid = validFrameCount(count);
      button.hidden = !valid;
      if (valid) {
        button.value = String(count);
        const seconds = count % fps === 0 ? count / fps : `${count}/${fps}`;
        setText(button, `Use ${count} ${count === 1 ? 'frame' : 'frames'} · ${seconds} s`);
      }
      return valid;
    };
    const below = update(e.shorterDuration, Math.floor(frames));
    const above = update(e.longerDuration, Math.ceil(frames));
    e.durationChoices.hidden = !below && !above;
  }
  clearRenderJobFeedback() {
    const e = this.el;
    this.copyRequest = null;
    setText(e.renderJobStatus, '');
    e.renderJobFallback.hidden = true;
    e.renderJobText.value = '';
  }
  async copyRenderJob() {
    const e = this.el;
    if (!this.renderJob || this.exporting) return;
    const json = JSON.stringify(this.renderJob, null, 2);
    const hadFocus = document.activeElement === e.copyRenderJob;
    this.callbacks.clearShare();
    this.clearRenderJobFeedback();
    const request = (this.copyRequest = Symbol());
    try {
      await navigator.clipboard.writeText(json);
      if (request === this.copyRequest) setText(e.renderJobStatus, 'Render job copied');
    } catch {
      if (request !== this.copyRequest) return;
      e.renderJobText.value = json;
      e.renderJobFallback.hidden = false;
      setText(e.renderJobStatus, 'Clipboard unavailable. Copy the JSON from the field below.');
      if (hadFocus && document.activeElement === e.copyRenderJob) {
        e.renderJobText.focus();
        e.renderJobText.select();
      }
    }
  }
  renderPreview(size, source) {
    const canvas = this.el.capturePreview;
    setProperty(canvas.style, 'aspectRatio', size.width + ' / ' + size.height);
    canvas.style.setProperty?.('--preview-ratio', String(size.width / size.height));
    const rect = canvas.getBoundingClientRect();
    const dpr = currentDpr();
    const scale = Math.min(1, (rect.width * dpr) / size.width, (rect.height * dpr) / size.height);
    const width = Math.max(1, Math.floor(size.width * scale));
    const height = Math.max(1, Math.floor(size.height * scale));
    if (canvas.width === width && canvas.height === height && this.previewSource === source) return;
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) throw new Error('Could not create the capture preview.');
    if (source === 'png') context.drawImage(this.session.png, 0, 0, width, height);
    else new Artwork(this.session.document, context, { width, height, dpr: 1 }).paint(0, true);
  }
  /** @param {'input' | 'change' | 'resize'} reason */
  prepare(reason = 'change') {
    const e = this.el;
    const video = e.captureType.value === 'video';
    setProperty(e.videoSettings, 'hidden', !video);
    setProperty(e.copyRenderJob, 'hidden', !video);
    setText(e.exportButton, video ? 'Export video' : 'Save PNG');
    this.videoFormat = this.renderJob = null;
    let validationError = '';
    /** @type {{width: number, height: number}} */
    let size = this.session.png;
    let source = 'png';
    if (video) {
      const options = this.options();
      const { frameCount, ...settings } = options;
      const duration = frameCount / options.fps;
      source = options.resolution;
      size = captureSize(source, size);
      const validCount = validFrameCount(frameCount);
      if (reason === 'change' && validCount) this.committedFrames = frameCount;
      if (validCount && FPS_OPTIONS.includes(options.fps))
        this.renderJob = { ...size, fps: options.fps, frameCount, document: this.session.document };
      this.showFrameChoices(options.fps, !validCount && e.durationUnit.value === 'seconds');
      setProperty(e.durationInput, 'ariaInvalid', String(!validCount));
      const recommended = recommendedDuration(size, options.fps);
      try {
        this.videoFormat = validateCaptureSpec({ ...options, ...size }).format;
      } catch (error) {
        validationError =
          !validCount && e.durationUnit.value !== 'frames'
            ? 'Enter a duration in seconds that resolves to a positive whole number of frames.'
            : error.message;
      }
      const length = this.renderJob
        ? ` · ${frameCount} ${frameCount === 1 ? 'frame' : 'frames'} · ${Number(duration.toFixed(3))} s`
        : '';
      setText(
        e.captureSummary,
        `${size.width} × ${size.height}${length}\n${options.fps} FPS · recommended up to ${recommended} s${duration > recommended ? ' · longer export may take time or reach the file limit' : ''}`
      );
      setText(e.capturePreviewNote, 'Frame 0 · Full ring set');
      // A resize while typing must not commit an intermediate duration.
      const saved = { ...settings, duration };
      if (
        reason === 'change' &&
        this.videoFormat &&
        Object.keys(saved).some((key) => saved[key] !== this.preferences.capture[key])
      ) {
        this.preferences.capture = saved;
        this.callbacks.savePreferences();
      }
    } else {
      setText(e.captureSummary, `${size.width} × ${size.height} · native PNG`);
      setText(e.capturePreviewNote, 'Exact current frame · includes accumulated trails');
    }
    if (reason !== 'resize' || validationError || e.exportButton.disabled)
      setText(e.captureError, validationError);
    setProperty(e.exportButton, 'disabled', video && !this.videoFormat);
    setProperty(e.copyRenderJob, 'disabled', !this.renderJob);
    // The session is frozen. Only output, resolution and layout affect the preview.
    if (source !== this.previewSource || reason === 'resize') {
      this.renderPreview(size, source);
      this.previewSource = source;
    }
  }
  refresh(reason) {
    if (!this.session || !this.el.captureDialog.open) return;
    if (this.exporting) {
      if (reason === 'resize') this.previewSource = null;
      return;
    }
    try {
      this.prepare(reason);
    } catch (error) {
      this.releasePreview();
      this.videoFormat = null;
      this.el.exportButton.disabled = true;
      this.el.copyRenderJob.disabled = !this.renderJob;
      setText(this.el.captureError, error.message);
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
    if (!this.videoFormat) return;
    this.callbacks.clearShare();
    this.clearRenderJobFeedback();
    const job = new AbortController();
    this.job = job;
    e.captureProgress.hidden = false;
    e.captureProgress.value = 0;
    e.cancelExportButton.hidden = false;
    e.exportStatus.textContent = 'Preparing video';
    const locked = [...e.captureDialog.querySelectorAll('button,input,select,textarea')].filter(
      (element) => element !== e.cancelExportButton
    );
    const disabled = locked.map((element) => element.disabled);
    locked.forEach((element) => {
      element.disabled = true;
    });
    e.cancelExportButton.focus();
    try {
      const result = await runVideoExport(
        { job: this.renderJob, format: this.videoFormat },
        job.signal,
        (state) => {
          if (this.destroyed || job.signal.aborted) return;
          if (state.type === 'progress') {
            setProperty(e.captureProgress, 'value', state.progress);
            setText(e.exportStatus, Math.round(state.progress * 100) + '% · Encoding video');
          } else if (state.phase === 'finalizing') {
            setProperty(e.captureProgress, 'value', 1);
            setText(e.exportStatus, '100% · Finalizing video');
          } else
            setText(
              e.exportStatus,
              state.phase === 'encoding' ? 'Encoding video' : 'Preparing video'
            );
        }
      );
      if (!this.destroyed && !job.signal.aborted)
        e.exportStatus.textContent =
          'Download started: ' +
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
        const error = e.captureError.textContent;
        const message = error || e.exportStatus.textContent;
        locked.forEach((element, i) => {
          element.disabled = disabled[i];
        });
        e.cancelExportButton.hidden = true;
        e.captureProgress.hidden = true;
        if (!this.callbacks.afterVideoExport({ message, failed: Boolean(error) })) {
          if (!this.previewSource) this.refresh('resize');
          e.exportButton.focus();
        }
      }
    }
  }
  cancel() {
    this.job?.abort();
  }
  releasePreview() {
    const canvas = this.el.capturePreview;
    this.previewSource = null;
    canvas.width = canvas.height = 1;
    canvas.style.aspectRatio = '';
    canvas.style.removeProperty?.('--preview-ratio');
  }
  release() {
    this.session = null;
    this.videoFormat = this.renderJob = null;
    this.clearRenderJobFeedback();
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
    on(e.copyRenderJob, 'click', () => this.copyRenderJob());
    on(e.cancelExportButton, 'click', () => this.cancel());
    const changed = (event) => {
      if (this.exporting || !this.session) return;
      if (event.target === e.captureType) this.pngRequest = null;
      setText(e.exportStatus, '');
      this.clearRenderJobFeedback();
      this.refresh(event.type);
    };
    on(e.durationInput, 'input', changed);
    on(e.durationInput, 'keydown', (event) => {
      if (event.isComposing || event.defaultPrevented || event.key !== 'Escape') return;
      const value =
        e.durationUnit.value === 'frames'
          ? this.committedFrames
          : this.committedFrames / Number(e.fpsInput.value);
      if (cancelNumberEdit(event, e.durationInput, String(value))) this.refresh('input');
    });
    on(e.durationUnit, 'change', (event) => {
      this.switchDurationUnit();
      changed(event);
    });
    for (const button of [e.shorterDuration, e.longerDuration])
      on(button, 'click', () => {
        if (this.exporting || button.hidden) return;
        this.setDuration('frames', Number(button.value));
        changed({ type: 'change', target: e.durationInput });
        e.durationInput.focus();
      });
    for (const input of [
      e.captureType,
      e.videoFormatInput,
      e.resolutionInput,
      e.durationInput,
      e.fpsInput,
    ])
      on(input, 'change', changed);
    on(window, 'resize', () => this.refresh('resize'));
  }
  destroy() {
    this.destroyed = true;
    this.cancel();
    this.release();
    if (this.el.captureDialog.open) this.el.captureDialog.close();
  }
}
