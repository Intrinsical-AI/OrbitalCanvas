import { PRESETS, presetValues, varyValues, PARAMETERS, RANGE_MODES } from '../model/parameters.js';
import { CAMERA_DEFAULTS, defaultDocument } from '../model/document.js';
import { Editor } from '../model/editor.js';
import { PARTICLE_BUDGET } from '../core/scene.js';
import { Artwork } from '../view/artwork.js';
import { Viewport, currentDpr } from '../view/viewport.js';
import { Animation } from './animation.js';
import { Controls } from './controls.js';
import { CameraInteraction } from './camera-interaction.js';
import { CaptureController } from './capture-controller.js';
import { setAttribute, setProperty, setPressed, setText } from './dom.js';
import {
  encodeDocument,
  loadDocument,
  readPreferences,
  storeDocument,
  storePreferences,
} from './persistence.js';

const systemAppearance = () =>
  matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
const editableText = (target) =>
  target?.closest(
    'textarea, [contenteditable]:not([contenteditable="false"]), input:not([type="range"]):not([type="checkbox"]):not([type="color"])'
  );
const title = (value) => value[0].toUpperCase() + value.slice(1);
const STATUS_DURATION = 4000;
const SHARE_HINT = 'Copy this configuration link';
const STORAGE_NOTICE = 'Changes work here, but this browser cannot save them for reload.';

export class App {
  constructor(doc, version) {
    this.doc = doc;
    this.el = Object.fromEntries(
      Array.from(doc.querySelectorAll('[id]'), (element) => [element.id, element])
    );
    this.abort = new AbortController();
    this.preferences = readPreferences();
    this.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const boot = loadDocument(location.hash, systemAppearance());
    if (this.reducedMotion && boot.source === 'defaults') boot.document.camera.autoOrbit = false;
    this.editor = new Editor(boot.document);
    this.destroyed = this.dirty = false;
    this.statusTimer = null;
    this.shareRequest = null;
    this.panelState = 'closed';
    const context = this.el.canvas.getContext('2d', { alpha: false });
    if (!context) throw new Error('Could not create the artwork canvas.');
    this.animation = new Animation(
      (dt, elapsed) => this.advance(dt, elapsed),
      (dt, clear, sync) => this.draw(dt, clear, sync)
    );
    this.viewport = new Viewport(this.el.canvas, context, () =>
      this.animation.invalidate({ clear: true })
    );
    this.artwork = new Artwork(this.document, context, this.viewport);
    this.controls = new Controls(
      this.el.controlsPanel,
      this.document,
      {
        begin: (label) => {
          this.cameraInteraction.finish();
          this.begin(label);
        },
        commit: () => this.commit(),
        cancel: () => this.cancelEdit(),
        change: (key, value, finish, label) => this.changeParameter(key, value, finish, label),
        resetGroup: (label, parameters) => {
          const entry = this.action(label + ' reset', { parameters });
          this.status(label + (entry ? ' reset' : ' already at defaults'), { transient: true });
        },
        group: (id, open) => {
          if (this.preferences.groups[id] === open) return;
          this.preferences.groups[id] = open;
          storePreferences(this.preferences);
        },
      },
      this.preferences.groups
    );
    this.capture = new CaptureController(this.el, this.on.bind(this), this.preferences, {
      status: (message, options) => this.status(message, options),
      savePreferences: () => storePreferences(this.preferences),
      beforeVideoExport: () => this.clearShare(),
      close: (wasRunning) => {
        this.clearShare();
        if (wasRunning) this.start();
        this.el.captureButton.focus();
      },
    });
    this.cameraInteraction = new CameraInteraction(this);
    this.el.versionLabel.textContent = 'Orbital Canvas · ' + version;
    this.bind();
    this.setPanel('closed');
    this.sync();
    this.animation.invalidate({ clear: true });
    this.animation.flush();
    this.paintPlay();
    if (!this.reducedMotion) this.start();
    if (boot.error) this.status(boot.error);
  }
  on(target, type, handler, options = {}) {
    target.addEventListener(type, handler, { ...options, signal: this.abort.signal });
  }
  get document() {
    return this.editor.document;
  }
  get running() {
    return this.animation.running;
  }
  begin(label) {
    // A new gesture takes precedence over a pending share's asynchronous focus/feedback.
    this.shareRequest = null;
    this.editor.begin(label);
  }
  apply(changes) {
    if (!changes.length) return;
    this.artwork.update(changes);
    const sync = changes.some(({ group, key }) => group !== 'camera' || key === 'autoOrbit');
    this.animation.invalidate({ clear: true, sync });
  }
  edit(patch) {
    this.apply(this.editor.edit(patch));
  }
  commit() {
    const entry = this.editor.commit();
    if (entry) this.changed();
    if (this.dirty) this.persist();
    this.paintHistory();
    return entry;
  }
  cancelEdit() {
    const entry = this.editor.cancel();
    if (entry) this.apply(entry.changes);
    this.paintHistory();
  }
  action(label, patch) {
    this.finishEdit();
    this.begin(label);
    this.edit(patch);
    return this.commit();
  }
  changeParameter(key, value, finish, label) {
    const patch = { parameters: { [key]: value } };
    if (finish) return this.action(label, patch);
    this.cameraInteraction.finish();
    this.begin(label);
    this.edit(patch);
  }
  undo(redo = false) {
    this.finishEdit();
    const entry = this.editor.undo(redo);
    if (entry) {
      this.apply(entry.changes);
      this.changed();
      this.status((redo ? 'Redid ' : 'Undid ') + entry.label, { transient: true });
      this.persist();
    } else this.status(redo ? 'Nothing to redo' : 'Nothing to undo', { transient: true });
    this.paintHistory();
  }
  clearShare() {
    const { shareLink, statusLine, captureShareStatus } = this.el;
    this.shareRequest = null;
    setProperty(shareLink, 'hidden', true);
    setProperty(shareLink, 'value', '');
    if (shareLink.parentNode !== statusLine.parentNode) statusLine.after(shareLink);
    setText(captureShareStatus, '');
    if (statusLine.textContent === SHARE_HINT) this.status('');
  }
  changed() {
    this.dirty = true;
    this.clearShare();
    if (location.hash) {
      const url = new URL(location.href);
      url.hash = '';
      window.history.replaceState(null, '', url);
    }
  }
  persist() {
    this.dirty = !storeDocument(this.artwork.snapshot());
    setText(this.el.storageNotice, this.dirty ? STORAGE_NOTICE : '');
  }
  matchedPreset() {
    return PRESETS.find((preset) =>
      Object.entries(presetValues(preset)).every(
        ([key, value]) => this.document.parameters[key] === value
      )
    );
  }
  paintHistory() {
    for (const button of this.doc.querySelectorAll('[data-action="undo"]'))
      setProperty(button, 'disabled', !this.editor.past.length);
    for (const button of this.doc.querySelectorAll('[data-action="redo"]'))
      setProperty(button, 'disabled', !this.editor.future.length);
  }
  sync() {
    const d = this.document,
      e = this.el;
    setProperty(this.doc.documentElement.dataset, 'theme', d.appearance);
    setProperty(e.themeColor, 'content', d.appearance === 'light' ? '#ffffff' : '#000000');
    this.controls.sync();
    setProperty(e.spawnSelect, 'value', d.parameters.spawnMode);
    setText(
      e.restartButton,
      d.parameters.spawnMode === 'static' ? 'Restart composition' : 'Restart introduction'
    );
    setProperty(e.rangeSelect, 'value', d.rangeMode);
    setProperty(e.autoOrbitInput, 'checked', d.camera.autoOrbit);
    setProperty(e.orbitField, 'hidden', d.view === '2d');
    for (const button of this.doc.querySelectorAll('[data-action="recenter"]'))
      setProperty(button, 'disabled', d.view === '2d');
    setProperty(e.canvas.dataset, 'view', d.view);
    setAttribute(
      e.canvas,
      'aria-label',
      d.view === '3d'
        ? 'Orbital composition. Arrow keys orbit; plus and minus zoom.'
        : 'Orbital composition in flat 2D projection.'
    );
    for (const button of e.viewToggle.children) setPressed(button, button.dataset.value === d.view);
    setText(
      e.themeButton,
      'Switch to ' + (d.appearance === 'dark' ? 'light' : 'dark') + ' appearance'
    );
    setProperty(e.shortcutsEnabled, 'checked', this.preferences.shortcuts);
    setProperty(e.diagnosticsEnabled, 'checked', this.preferences.diagnostics);
    const matched = this.matchedPreset();
    const preset = matched?.label ?? 'Custom';
    setText(e.presetName, preset);
    for (const card of e.presetCards.children)
      setPressed(card, card.dataset.preset === matched?.id);
    this.paintHistory();
    this.updateBudget();
    this.paintDiagnostics();
    this.describeComposition(preset);
  }
  updateBudget() {
    const over = this.artwork.scene.particleCount > PARTICLE_BUDGET;
    if (over === this.overBudget) return;
    this.overBudget = over;
    this.el.budgetNotice.textContent = over
      ? `More than ${PARTICLE_BUDGET.toLocaleString('en-US')} particles · rendering may slow down`
      : '';
  }
  paintDiagnostics(reset = false) {
    const field = this.el.diagnostics;
    setProperty(field, 'hidden', !this.preferences.diagnostics);
    if (reset) {
      this.fpsFrames = this.fpsElapsed = 0;
      this.skipDiagnosticsFrame = false;
    }
    if (!this.preferences.diagnostics) return;
    const particles = this.artwork.scene.particleCount + ' particles';
    if (!this.running) setText(field, 'Paused · ' + particles);
    else if (reset) setText(field, 'Measuring… · ' + particles);
  }
  describeComposition(preset = this.matchedPreset()?.label ?? 'Custom') {
    const d = this.document;
    const p = d.parameters;
    const rings =
      p.spawnMode === 'static'
        ? `${p.ringCount} ${p.ringCount === 1 ? 'ring' : 'rings'}`
        : p.maxRings + '-ring budget';
    const summary = [
      preset,
      d.view.toUpperCase(),
      title(p.spawnMode),
      rings,
      p.numPoints + ' particles per ring',
      this.running ? 'Playing' : 'Paused',
    ].join(' · ');
    setText(this.el.compositionSummary, summary);
  }
  start() {
    if (this.running || this.destroyed || this.el.captureDialog.open) return;
    this.animation.start();
    this.paintPlay();
  }
  stop() {
    this.animation.stop();
    this.paintPlay();
  }
  paintPlay() {
    const label = this.running ? 'Pause' : 'Play';
    setText(this.el.playButton, label);
    setAttribute(this.el.playButton, 'aria-label', label + ' animation');
    this.paintDiagnostics(true);
    this.describeComposition();
  }
  advance(dt, elapsed) {
    this.artwork.advance(dt, this.cameraInteraction.active);
    this.updateBudget();
    if (!this.preferences.diagnostics || this.doc.hidden) return;
    if (this.skipDiagnosticsFrame) {
      this.skipDiagnosticsFrame = false;
      return;
    }
    this.fpsFrames++;
    this.fpsElapsed += elapsed;
    if (this.fpsElapsed < 1) return;
    const fps = Math.round(this.fpsFrames / this.fpsElapsed);
    setText(this.el.diagnostics, `${fps} FPS · ${this.artwork.scene.particleCount} particles`);
    this.fpsFrames = this.fpsElapsed = 0;
  }
  draw(dt, clear, sync) {
    if (this.viewport.dpr !== currentDpr()) {
      this.viewport.sync();
      clear = true;
    }
    if (sync) this.sync();
    this.artwork.paint(dt, clear);
  }
  setPanel(state) {
    this.panelState = state;
    const e = this.el;
    const hidden = state === 'hidden',
      open = state === 'explore' || state === 'edit';
    this.doc.body.dataset.panel = state;
    if (hidden) {
      e.moreMenu.open = false;
      this.shareRequest = null;
    }
    e.topBar.hidden = e.bottomBar.hidden = e.messages.hidden = hidden;
    e.panel.hidden = !open;
    e.explorePage.hidden = state !== 'explore';
    e.editPage.hidden = state !== 'edit';
    setPressed(e.exploreTab, state === 'explore');
    setPressed(e.editTab, state === 'edit');
    setAttribute(e.panelToggle, 'aria-expanded', String(state === 'edit'));
    setAttribute(e.presetsButton, 'aria-expanded', String(state === 'explore'));
    e.showUiButton.hidden = !hidden;
    this.viewport.sync();
  }
  togglePanel(page) {
    const wasHidden = this.panelState === 'hidden';
    this.setPanel(this.panelState === page ? 'closed' : page);
    if (wasHidden) (page === 'edit' ? this.el.panelToggle : this.el.presetsButton).focus();
  }
  closePanel() {
    const target = this.panelState === 'explore' ? this.el.presetsButton : this.el.panelToggle;
    this.setPanel('closed');
    target.focus();
  }
  toggleUi(hidden = this.panelState !== 'hidden') {
    if (this.capture.exporting) return;
    this.setPanel(hidden ? 'hidden' : 'closed');
    (hidden ? this.el.showUiButton : this.el.panelToggle).focus();
  }
  restart(population) {
    this.artwork.restart(population);
    this.animation.invalidate({ clear: true, sync: true });
  }
  applyPreset(preset) {
    const entry = this.action('preset ' + preset.label, { parameters: presetValues(preset) });
    this.restart('full');
    this.status(preset.label + (entry ? ' applied · Undo available' : ' restarted'), {
      transient: true,
    });
  }
  variation() {
    const entry = this.action('variation', {
      parameters: varyValues(
        this.document.parameters,
        this.document.rangeMode,
        Number(this.el.strengthSelect.value)
      ),
    });
    this.status(entry ? 'Variation created · Undo available' : 'Unchanged composition', {
      transient: true,
    });
  }
  recenter() {
    if (this.document.view !== '3d') return;
    const { yaw, pitch, zoom } = CAMERA_DEFAULTS;
    this.action('recenter camera', { camera: { yaw, pitch, zoom } });
  }
  status(message, { transient = false } = {}) {
    if (this.destroyed) return;
    clearTimeout(this.statusTimer);
    this.statusTimer = null;
    this.el.statusLine.textContent = message;
    if (transient && message) {
      const timer = setTimeout(() => {
        if (this.statusTimer !== timer) return;
        this.statusTimer = null;
        this.el.statusLine.textContent = '';
      }, STATUS_DURATION);
      this.statusTimer = timer;
    }
  }
  finishEdit() {
    if (this.cameraInteraction.active) this.cameraInteraction.finish();
    else this.commit();
  }
  flushArtwork() {
    this.viewport.sync();
    this.animation.flush();
  }
  openCapture() {
    if (this.el.captureDialog.open) return;
    this.finishEdit();
    this.clearShare();
    const wasRunning = this.running;
    this.stop();
    this.flushArtwork();
    try {
      this.capture.open(this.artwork.snapshot(), this.el.canvas, wasRunning);
    } catch (error) {
      this.status(error.message);
      if (wasRunning) this.start();
    }
  }
  savePng() {
    this.finishEdit();
    this.flushArtwork();
    this.capture.savePng(this.el.canvas);
  }
  async share() {
    if (this.capture.exporting) return;
    this.finishEdit();
    const url = new URL(location.href);
    url.hash = encodeDocument(this.artwork.snapshot());
    this.clearShare();
    window.history.replaceState(null, '', url);
    const session = this.capture.session;
    const request = (this.shareRequest = Symbol());
    // A pending share must not steal focus from an edit, a new dialog or an active export.
    const current = () =>
      !this.destroyed &&
      this.shareRequest === request &&
      location.href === url.href &&
      this.capture.session === session &&
      !this.capture.exporting &&
      this.panelState !== 'hidden' &&
      !this.el.shortcuts.open;
    const feedback = (message, transient = true) => {
      // Capture has its own visible status; the editor is inert behind the modal.
      if (session) setText(this.el.captureShareStatus, message);
      else this.status(message, { transient });
    };
    if (navigator.share) {
      try {
        await navigator.share({ title: 'Orbital Canvas', url: url.href });
        if (current()) feedback('Configuration shared');
        return;
      } catch (error) {
        if (!current()) return;
        if (error.name === 'AbortError') {
          feedback('Sharing cancelled');
          return;
        }
      }
    }
    try {
      await navigator.clipboard.writeText(url.href);
      if (current()) feedback('Configuration link copied');
    } catch {
      if (!current()) return;
      const field = this.el.shareLink;
      (session ? this.el.captureShareStatus : this.el.statusLine).after(field);
      field.value = url.href;
      field.hidden = false;
      feedback(SHARE_HINT, false);
      field.focus();
      field.select();
    }
  }
  bind() {
    const e = this.el;
    this.on(e.panelClose, 'click', () => this.closePanel());
    this.on(e.exploreTab, 'click', () => this.setPanel('explore'));
    this.on(e.editTab, 'click', () => this.setPanel('edit'));
    this.on(e.expandButton, 'click', () => {
      const expanded = e.panel.classList.toggle('is-expanded');
      e.expandButton.textContent = expanded ? 'Collapse' : 'Expand';
      e.expandButton.setAttribute('aria-expanded', String(expanded));
      this.viewport.sync();
    });
    for (const preset of PRESETS) {
      const card = this.doc.createElement('button');
      card.type = 'button';
      card.dataset.preset = preset.id;
      card.className = 'preset-card';
      const image = this.doc.createElement('img');
      image.src = new URL(`../../resources/preset-${preset.id}.png`, import.meta.url).href;
      image.alt = '';
      image.width = image.height = 160;
      image.loading = 'lazy';
      image.decoding = 'async';
      const label = this.doc.createElement('span');
      label.textContent = preset.label;
      card.append(image, label);
      e.presetCards.append(card);
      this.on(card, 'click', () => this.applyPreset(preset));
    }
    e.spawnSelect.replaceChildren(
      ...PARAMETERS.spawnMode.options.map((v) => new Option(title(v), v))
    );
    e.rangeSelect.replaceChildren(...RANGE_MODES.map((v) => new Option(title(v), v)));
    this.on(e.spawnSelect, 'change', () =>
      this.changeParameter('spawnMode', e.spawnSelect.value, true, 'Ring lifecycle')
    );
    this.on(e.rangeSelect, 'change', () =>
      this.action('Parameter range', { rangeMode: e.rangeSelect.value })
    );
    this.on(e.autoOrbitInput, 'change', () =>
      this.action('camera motion', { camera: { autoOrbit: e.autoOrbitInput.checked } })
    );
    const projection = (view) => this.action('projection', { view });
    for (const button of e.viewToggle.children)
      this.on(button, 'click', () => projection(button.dataset.value));
    const actions = {
      play: () => (this.running ? this.stop() : this.start()),
      edit: () => this.togglePanel('edit'),
      presets: () => this.togglePanel('explore'),
      undo: () => this.undo(),
      redo: () => this.undo(true),
      variation: () => this.variation(),
      share: () => this.share(),
      recenter: () => this.recenter(),
      appearance: () =>
        this.action('appearance', {
          appearance: this.document.appearance === 'dark' ? 'light' : 'dark',
        }),
      restart: () => {
        const fixed = this.document.parameters.spawnMode === 'static';
        this.restart(fixed ? 'full' : 'intro');
        this.status(fixed ? 'Composition restarted' : 'Introduction restarted', {
          transient: true,
        });
      },
      reset: () => {
        const document = defaultDocument(systemAppearance());
        if (this.reducedMotion) document.camera.autoOrbit = false;
        const entry = this.action('Reset document', document);
        this.restart('full');
        this.status(entry ? 'Document reset · Undo available' : 'Composition restarted', {
          transient: true,
        });
      },
      hide: () => this.toggleUi(true),
      show: () => this.toggleUi(false),
      fullscreen: () => this.fullscreen(),
      help: () => {
        this.shareRequest = null;
        e.shortcuts.showModal();
      },
      capture: () => this.openCapture(),
    };
    this.on(this.doc, 'click', (event) => {
      if (e.moreMenu.open && !e.moreMenu.contains(event.target)) e.moreMenu.open = false;
      const button = event.target.closest('[data-action]');
      if (!button || button.disabled) return;
      if (e.moreMenu.contains(button)) {
        e.moreMenu.open = false;
        e.moreMenu.querySelector('summary').focus();
      }
      actions[button.dataset.action]();
    });
    this.on(this.doc, 'focusin', (event) => {
      if (e.moreMenu.open && !e.moreMenu.contains(event.target)) e.moreMenu.open = false;
    });
    this.shortcuts = {
      p: actions.edit,
      2: () => projection('2d'),
      3: () => projection('3d'),
      '?': actions.help,
      f: actions.fullscreen,
      h: () => this.toggleUi(),
      r: actions.variation,
      s: () => this.savePng(),
      0: actions.recenter,
    };
    e.fullscreenButton.disabled = !this.doc.fullscreenEnabled;
    this.on(e.shortcutsClose, 'click', () => e.shortcuts.close());
    this.on(e.shortcutsEnabled, 'change', () => {
      this.preferences.shortcuts = e.shortcutsEnabled.checked;
      storePreferences(this.preferences);
    });
    this.on(e.diagnosticsEnabled, 'change', () => {
      this.preferences.diagnostics = e.diagnosticsEnabled.checked;
      storePreferences(this.preferences);
      this.paintDiagnostics(true);
    });
    this.on(window, 'pagehide', () => this.finishEdit());
    this.on(this.doc, 'visibilitychange', () => this.visibilityChanged());
    this.on(this.doc, 'keydown', (event) => this.keydown(event));
  }
  visibilityChanged() {
    if (this.doc.hidden) this.finishEdit();
    else if (this.running && this.preferences.diagnostics) {
      this.paintDiagnostics(true);
      // The first RAF elapsed value still spans the time spent in the background.
      this.skipDiagnosticsFrame = true;
    }
  }
  async fullscreen() {
    try {
      if (this.doc.fullscreenElement) await this.doc.exitFullscreen();
      else await this.doc.documentElement.requestFullscreen();
    } catch {
      this.status('Full screen is unavailable in this browser.');
    }
  }
  keydown(event) {
    const e = this.el;
    const modal = e.captureDialog.open ? e.captureDialog : e.shortcuts.open ? e.shortcuts : null;
    if (modal && event.key === 'Tab' && !event.ctrlKey && !event.altKey && !event.metaKey) {
      const fields = [
        ...modal.querySelectorAll('button,input,select,textarea,a[href],[tabindex]'),
      ].filter((field) => !field.disabled && field.tabIndex >= 0 && field.getClientRects().length);
      const index = fields.indexOf(this.doc.activeElement);
      const next =
        index < 0
          ? event.shiftKey
            ? fields.length - 1
            : 0
          : (index + (event.shiftKey ? -1 : 1) + fields.length) % fields.length;
      event.preventDefault();
      (fields[next] ?? modal).focus();
      return;
    }
    if (event.key === 'Escape') {
      if (this.capture.exporting) {
        event.preventDefault();
        this.capture.cancel();
        return;
      }
      if (modal) return;
      if (this.panelState === 'closed' && !e.moreMenu.open) return;
      event.preventDefault();
      if (this.panelState === 'hidden') this.toggleUi(false);
      else if (e.moreMenu.open) {
        e.moreMenu.open = false;
        e.moreMenu.querySelector('summary').focus();
      } else if (this.panelState !== 'closed') this.closePanel();
      return;
    }
    if (modal || event.isComposing) return;
    const text = editableText(event.target);
    const key = event.key.toLowerCase();
    const historyKey = (event.ctrlKey || event.metaKey) && !event.altKey && key === 'z';
    const redoKey =
      event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && key === 'y';
    if (historyKey || redoKey) {
      if (text) return;
      event.preventDefault();
      this.undo(redoKey || event.shiftKey);
      return;
    }
    if (
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      text ||
      this.cameraInteraction.keydown(event)
    )
      return;
    if (event.target.closest('input,select,textarea,[contenteditable]')) return;
    if (event.key === ' ' && !event.repeat && !event.target.closest('button,a,summary')) {
      event.preventDefault();
      this.running ? this.stop() : this.start();
      return;
    }
    if (!this.preferences.shortcuts || event.repeat || (key === '0' && this.document.view === '2d'))
      return;
    const action = this.shortcuts[key];
    if (action) {
      event.preventDefault();
      action();
    }
  }
  destroy() {
    if (this.destroyed) return;
    this.finishEdit();
    this.destroyed = true;
    this.shareRequest = null;
    clearTimeout(this.statusTimer);
    this.statusTimer = null;
    this.animation.destroy();
    this.abort.abort();
    this.capture.destroy();
    this.viewport.destroy();
    this.controls.destroy();
    if (this.el.shortcuts.open) this.el.shortcuts.close();
  }
}
