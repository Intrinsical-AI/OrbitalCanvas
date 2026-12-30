import { PRESETS, presetValues, varyValues, PARAMETERS, RANGE_MODES } from '../model/parameters.js';
import {
  CAMERA_DEFAULTS,
  cameraFromDisplay,
  cameraToDisplay,
  defaultDocument,
} from '../model/document.js';
import { Editor } from '../model/editor.js';
import { PARTICLE_BUDGET } from '../core/scene.js';
import { Artwork } from '../view/artwork.js';
import { freeCameraPatch } from '../view/camera.js';
import { Viewport } from '../view/viewport.js';
import { Animation } from './animation.js';
import { Controls } from './controls.js';
import { CameraInteraction } from './camera-interaction.js';
import { CaptureController } from './capture-controller.js';
import { Panels } from './panels.js';
import { Sharing } from './sharing.js';
import { handleKeydown } from './keyboard.js';
import {
  cancelNumberEdit,
  readNumber,
  setAttribute,
  setProperty,
  setPressed,
  setText,
} from './dom.js';
import { loadDocument, readPreferences, storeDocument, storePreferences } from './persistence.js';

const systemAppearance = () =>
  matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
const title = (value) => value[0].toUpperCase() + value.slice(1);
const STATUS_DURATION = 4000;
const STORAGE_NOTICE = 'Changes work here, but this browser cannot save them for reload.';

function flightValue(camera, key) {
  const value = cameraToDisplay(key, camera[key]);
  return String(Number(value.toFixed(6)));
}

export class App {
  constructor(doc, version) {
    this.doc = doc;
    this.el = Object.fromEntries(
      Array.from(doc.querySelectorAll('[id]'), (element) => [element.id, element])
    );
    this.flightInputs = [...this.el.flightFields.querySelectorAll('input[data-camera]')];
    this.abort = new AbortController();
    this.preferences = readPreferences();
    this.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.pressedKeys = new Set();
    this.documentHash = location.hash;
    const boot = this.loadComposition(this.documentHash);
    this.editor = new Editor(boot.document);
    this.destroyed = this.dirty = false;
    this.statusTimer = null;
    this.recoveryNotice = '';
    const context = this.el.canvas.getContext('2d', { alpha: false });
    if (!context) throw new Error('Could not create the artwork canvas.');
    this.animation = new Animation(
      (dt, elapsed) => this.advance(dt, elapsed),
      (dt, clear) => this.draw(dt, clear),
      () => this.sync(),
      () => this.viewport.needsResize
    );
    this.viewport = new Viewport(this.el.canvas, context, () => this.animation.schedule());
    this.artwork = new Artwork(this.document, context, this.viewport);
    this.sharing = new Sharing(this);
    this.panels = new Panels(this.doc, this.el, this.viewport, {
      onHide: () => this.sharing.clear(),
      canToggle: () => !this.capture.exporting,
    });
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
          this.persistPreferences();
        },
      },
      this.preferences.groups
    );
    this.capture = new CaptureController(this.el, this.on.bind(this), this.preferences, {
      status: (message, options) => this.status(message, options),
      savePreferences: () => this.persistPreferences(),
      clearShare: () => this.sharing.clear(),
      afterVideoExport: (feedback) => this.followHash(feedback),
      close: (wasRunning) => {
        this.sharing.clear();
        if (wasRunning) this.start();
        this.el.captureButton.focus();
      },
    });
    this.cameraInteraction = new CameraInteraction(this);
    this.el.versionLabel.textContent = 'Orbital Canvas · ' + version;
    this.bind();
    this.panels.set('closed');
    this.paintHistory();
    this.describeCamera();
    this.animation.invalidate({ clear: true, sync: true });
    this.animation.flush();
    if (this.reducedMotion) this.paintPlay();
    else this.start();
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
  get navigating() {
    return this.documentHash !== location.hash;
  }
  replaceHash(url) {
    window.history.replaceState(null, '', url);
    this.documentHash = url.hash;
  }
  loadComposition(hash) {
    const result = loadDocument(hash, systemAppearance());
    this.storageBase = result.base;
    if (this.reducedMotion && result.source === 'defaults')
      result.document.camera.autoOrbit = false;
    return result;
  }
  followHash(exportFeedback) {
    const e = this.el;
    setText(
      e.captureNavigation,
      this.navigating && this.capture.exporting
        ? 'The new configuration will open after export.'
        : ''
    );
    if (!this.navigating || this.capture.exporting) return false;

    // Finish the old edit while the new URL is still distinct from its document's hash.
    this.controls.retireRangeDrag();
    const focused = this.doc.activeElement;
    const input = e.editPage.contains(focused) && focused.matches('input');
    if (input) focused.blur();
    this.finishEdit();
    this.pressedKeys.clear();
    if (this.dirty) {
      const current = new URL(location.href);
      current.hash = this.documentHash;
      this.replaceHash(current);
      return false;
    }
    this.documentHash = location.hash;
    this.sharing.clear();
    this.capture.invalidatePng();
    if (e.captureDialog.open) this.capture.close();
    if (e.shortcuts.open) e.shortcuts.close();

    const incoming = this.loadComposition(this.documentHash);
    this.editor.load(incoming.document);
    setText(e.storageNotice, this.recoveryNotice);
    this.restart('full');
    this.flushArtwork();
    this.paintHistory();
    this.describeCamera();
    const active = this.doc.activeElement;
    if (
      focused &&
      focused !== this.doc.body &&
      (active === this.doc.body || active?.matches(':disabled') || !active?.getClientRects().length)
    ) {
      const target =
        input && !focused.disabled && focused.getClientRects().length ? focused : e.canvas;
      target.focus({ preventScroll: true });
    }

    const message = incoming.error || 'Composition opened';
    this.status([exportFeedback?.message, message].filter(Boolean).join(' · '), {
      transient: !incoming.error && !exportFeedback?.failed,
    });
    return true;
  }
  begin(label) {
    // A new gesture takes precedence over a pending share's asynchronous focus/feedback.
    this.sharing.invalidate();
    this.editor.begin(label);
  }
  apply(changes) {
    if (!changes.length) return;
    const motionOnly = changes.every(
      ({ group, key }) =>
        (group === 'parameters' && ['speed', 'circleInterval', 'fadeDuration'].includes(key)) ||
        (group === 'camera' && key === 'autoOrbit')
    );
    // Only the spawn deadline needs updating before the next simulation step.
    if (motionOnly) {
      if (changes.some(({ key }) => key === 'circleInterval')) this.artwork.update(changes);
      this.animation.invalidate({ sync: true, repaint: false });
      return;
    }
    const restarted = this.artwork.update(changes);
    const clear =
      !this.running ||
      restarted ||
      changes.some(({ key }) => key === 'appearance' || key === 'view' || key === 'mode');
    // Pose fields and the accessible camera description follow a committed gesture.
    const sync = changes.some(
      ({ group, key }) => group !== 'camera' || key === 'mode' || key === 'autoOrbit'
    );
    this.animation.invalidate({ clear, sync });
  }
  edit(patch) {
    this.apply(this.editor.edit(patch));
  }
  commit() {
    const entry = this.editor.commit();
    if (entry) this.changed(entry.changes);
    else if (this.dirty) this.persist();
    return entry;
  }
  cancelEdit() {
    const entry = this.editor.cancel();
    if (entry) this.apply(entry.changes);
  }
  action(label, patch, { restart = false } = {}) {
    this.finishEdit();
    this.begin(label);
    const changes = this.editor.edit(patch);
    // Presets and reset replace the population, even if the document was unchanged.
    if (restart) this.restart('full');
    else this.apply(changes);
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
      this.changed(entry.changes);
      this.status((redo ? 'Redid ' : 'Undid ') + entry.label, { transient: true });
    } else this.status(redo ? 'Nothing to redo' : 'Nothing to undo', { transient: true });
  }
  changed(changes) {
    if (changes.some(({ group, key }) => group === 'camera' || key === 'view'))
      this.describeCamera();
    this.sharing.clear();
    if (location.hash && !this.navigating) {
      const url = new URL(location.href);
      url.hash = '';
      this.replaceHash(url);
    }
    this.paintHistory();
    this.persist();
  }
  persist() {
    const result = storeDocument(this.document, this.storageBase);
    if (result.ok) this.storageBase = result.base;
    this.dirty = !result.ok;
    if (result.recoveryKey)
      this.recoveryNotice = `Original composition retained in local storage: ${result.recoveryKey}.`;
    setText(
      this.el.storageNotice,
      this.dirty ? `${STORAGE_NOTICE} ${result.error}` : (this.recoveryNotice ?? '')
    );
  }
  persistPreferences() {
    const result = storePreferences(this.preferences);
    if (!result.ok) this.status(`Could not save preferences. ${result.error}`);
    else if (result.recoveryKey)
      this.status(`Original preferences retained in local storage: ${result.recoveryKey}.`);
  }
  matchedPreset() {
    return PRESETS.find((preset) =>
      Object.entries(presetValues(preset)).every(
        ([key, value]) => this.document.parameters[key] === value
      )
    );
  }
  paintHistory() {
    const active = this.doc.activeElement;
    const actions = { undo: this.editor.past, redo: this.editor.future };
    for (const button of this.doc.querySelectorAll('[data-action="undo"],[data-action="redo"]'))
      setProperty(button, 'disabled', !actions[button.dataset.action].length);
    // Keep focus in the same set of history controls when the last undo/redo becomes disabled.
    const action = active?.dataset.action;
    if ((action === 'undo' || action === 'redo') && active.disabled) {
      const other = action === 'undo' ? 'redo' : 'undo';
      active.parentElement.querySelector(`[data-action="${other}"]:enabled`)?.focus();
    }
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
    setProperty(e.orbitField, 'hidden', d.view === '2d' || d.camera.mode === 'free');
    setProperty(e.cameraModeField, 'hidden', d.view === '2d' || d.rangeMode === 'safe');
    setProperty(e.cameraModeInput, 'value', d.camera.mode);
    setProperty(e.flightFields, 'hidden', d.view === '2d' || d.camera.mode !== 'free');
    for (const button of this.doc.querySelectorAll('[data-action="recenter"]'))
      setProperty(button, 'disabled', d.view === '2d');
    setProperty(e.canvas.dataset, 'view', d.view);
    setAttribute(e.canvas, 'role', d.view === '3d' ? 'application' : 'img');
    setAttribute(
      e.canvas,
      'aria-describedby',
      d.view === '3d' ? 'compositionSummary cameraSummary' : 'compositionSummary'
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
      setAttribute(card, 'aria-current', card.dataset.preset === matched?.id ? 'true' : null);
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
  describeCamera() {
    const { camera, view } = this.document;
    setProperty(this.el.cameraSummary, 'hidden', view !== '3d');
    if (view !== '3d') return;
    const degrees = (radians) => Math.round((radians * 180) / Math.PI) + '°';
    if (camera.mode === 'free') {
      for (const input of this.flightInputs)
        if (input !== this.doc.activeElement)
          setProperty(input, 'value', flightValue(camera, input.dataset.camera));
      const move = this.preferences.shortcuts ? ' W A S D move. Q and E descend and rise.' : '';
      setText(
        this.el.cameraSummary,
        `Free flight. Yaw ${degrees(camera.freeYaw)}, pitch ${degrees(camera.freePitch)}, roll ${degrees(camera.roll)}, zoom ${Number(camera.freeZoom.toFixed(2))}×. Arrow keys look. Plus and minus zoom.${move}`
      );
      return;
    }
    const motion = camera.autoOrbit ? 'Auto-orbit on. Last camera setting' : 'Auto-orbit off';
    setText(
      this.el.cameraSummary,
      `${motion}. Yaw ${degrees(camera.yaw)}, pitch ${degrees(camera.pitch)}, zoom ${Number(camera.zoom.toFixed(2))}×. Arrow keys orbit. Plus and minus zoom.`
    );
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
  draw(dt, clear) {
    const resized = this.viewport.apply();
    this.artwork.paint(dt, clear || resized);
  }
  restart(population) {
    this.artwork.restart(population);
    this.animation.invalidate({ clear: true, sync: true });
  }
  applyPreset(preset) {
    const entry = this.action(
      'preset ' + preset.label,
      { parameters: presetValues(preset) },
      { restart: true }
    );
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
    const patch =
      this.document.camera.mode === 'free'
        ? freeCameraPatch(CAMERA_DEFAULTS)
        : { yaw, pitch, zoom };
    if (this.action('recenter camera', { camera: patch }))
      this.animation.invalidate({ clear: true });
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
    this.viewport.measure();
    this.animation.flush();
  }
  openCapture() {
    if (this.el.captureDialog.open) return;
    this.finishEdit();
    this.sharing.clear();
    const wasRunning = this.running;
    this.stop();
    this.flushArtwork();
    try {
      this.capture.open(structuredClone(this.document), this.el.canvas, wasRunning);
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
  bind() {
    const e = this.el;
    this.panels.bind(this.on.bind(this));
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
    this.on(e.cameraModeInput, 'change', () =>
      this.action('Camera mode', {
        camera:
          e.cameraModeInput.value === 'free'
            ? freeCameraPatch(this.document.camera)
            : { mode: 'orbit' },
      })
    );
    for (const input of this.flightInputs) {
      const key = input.dataset.camera;
      this.on(input, 'keydown', (event) => {
        if (event.isComposing || event.defaultPrevented) return;
        if (cancelNumberEdit(event, input, flightValue(this.document.camera, key))) return;
        if (event.key !== 'Enter') return;
        event.preventDefault();
        input.blur();
      });
      this.on(input, 'change', () => {
        const value = readNumber(input);
        if (Number.isFinite(value) && input.value !== flightValue(this.document.camera, key))
          this.action('Camera pose', {
            camera: { [key]: cameraFromDisplay(key, value) },
          });
        input.value = flightValue(this.document.camera, key);
      });
    }
    const projection = (view) => this.action('projection', { view });
    for (const button of e.viewToggle.children)
      this.on(button, 'click', () => projection(button.dataset.value));
    const actions = {
      play: () => (this.running ? this.stop() : this.start()),
      edit: () => this.panels.toggle('edit'),
      presets: () => this.panels.toggle('explore'),
      undo: () => this.undo(),
      redo: () => this.undo(true),
      variation: () => this.variation(),
      share: () => this.sharing.share(),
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
        const entry = this.action('Reset document', document, { restart: true });
        this.status(entry ? 'Document reset · Undo available' : 'Composition restarted', {
          transient: true,
        });
      },
      hide: () => this.panels.toggleUi(true),
      show: () => this.panels.toggleUi(false),
      fullscreen: () => this.fullscreen(),
      help: () => {
        this.sharing.invalidate();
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
      h: () => this.panels.toggleUi(),
      r: actions.variation,
      s: () => this.savePng(),
      0: actions.recenter,
    };
    e.fullscreenButton.disabled = !this.doc.fullscreenEnabled;
    this.on(e.shortcutsClose, 'click', () => e.shortcuts.close());
    this.on(e.shortcutsEnabled, 'change', () => {
      this.preferences.shortcuts = e.shortcutsEnabled.checked;
      this.describeCamera();
      this.persistPreferences();
    });
    this.on(e.diagnosticsEnabled, 'change', () => {
      this.preferences.diagnostics = e.diagnosticsEnabled.checked;
      this.persistPreferences();
      this.paintDiagnostics(true);
    });
    this.on(window, 'hashchange', () => this.followHash());
    this.on(window, 'pagehide', () => this.finishEdit());
    this.on(window, 'blur', () => this.pressedKeys.clear());
    this.on(this.doc, 'visibilitychange', () => this.visibilityChanged());
    this.on(this.doc, 'keyup', ({ code }) => this.pressedKeys.delete(code), { capture: true });
    this.on(
      this.doc,
      'keydown',
      (event) => {
        if (!event.code || event.isComposing) return;
        // Check before the range and number inputs can apply native autorepeat.
        if (!event.repeat) this.pressedKeys.add(event.code);
        else if (!this.pressedKeys.has(event.code)) event.preventDefault();
      },
      { capture: true }
    );
    this.on(this.doc, 'keydown', (event) => handleKeydown(this, event));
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
  destroy() {
    if (this.destroyed) return;
    this.finishEdit();
    this.destroyed = true;
    this.sharing.invalidate();
    clearTimeout(this.statusTimer);
    this.statusTimer = null;
    this.animation.destroy();
    this.panels.destroy();
    this.abort.abort();
    this.capture.destroy();
    this.viewport.destroy();
    this.controls.destroy();
    if (this.el.shortcuts.open) this.el.shortcuts.close();
  }
}
