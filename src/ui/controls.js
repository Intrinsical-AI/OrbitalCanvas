import {
  PARAMETERS,
  DEFAULTS,
  rangeBounds,
  displayValue,
  fromDisplay,
} from '../model/parameters.js';
import { PALETTES } from '../view/artwork.js';
import {
  cancelNumberEdit,
  readNumber,
  setAttribute,
  setProperty,
  setPressed,
  setText,
} from './dom.js';

// Presentation only. Domains, defaults and units conversion come from the model.
const SECTIONS = { form: 'Form', motion: 'Motion', style: 'Style' };
const FIELDS = [
  ['numPoints', 'Particles per ring', null],
  ['planeAngle', 'Plane tilt per ring', null, '°'],
  ['speed', 'Speed', null, ' rad/s'],
  ['size', 'Particle size', null],
  ['chordAlpha', 'Chord opacity', null],
  ['trailHalfLife', 'Trail length', null, ' s'],
  ['lineWidth', 'Chord width', 'style'],
  ['innerRatio', 'Inner hole', 'form', '%'],
  ['ringSpacing', 'Ring spacing', 'form', '%'],
  ['circleInterval', 'Spawn interval', 'motion', ' s'],
  ['fadeDuration', 'Ring fade', 'motion', ' s'],
  ['maxRings', 'Ring budget', 'form'],
  ['ringCount', 'Ring count', 'form'],
  ['edgeFrequency', 'Chord change interval', 'motion', ' ms'],
  ['continuousChords', 'Keep chords visible', 'motion'],
  ['color', 'Particle colour', 'style'],
  ['shape', 'Particle shape', 'style'],
  ['chromaticChords', 'Chromatic chords', 'style'],
  ['glow', 'Glow', 'style'],
];
const ADJUST_KEYS = [
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'Home',
  'End',
  'PageUp',
  'PageDown',
];
const CHORD_FIELDS = ['lineWidth', 'chromaticChords', 'edgeFrequency', 'continuousChords'];
const CHORD_HINT_ID = 'chordSettingsHint';
const CONTRAST_NOTE_ID = 'colorContrastNote';
// WCAG 2.2 minimum contrast for graphical objects. Informative only: never changes the colour.
const MIN_CONTRAST = 3;
const RESET_ICON =
  '<svg class="icon" viewBox="0 0 20 20" aria-hidden="true" focusable="false"><path d="M5 6.5A6 6 0 1 1 4 10M5 2.8v3.7h3.7"/></svg>';

function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a, b) {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}

function fieldHidden(key, doc) {
  const mode = PARAMETERS[key].spawnMode;
  return Boolean(mode && mode !== doc.parameters.spawnMode);
}
function fieldDisabled(key, doc) {
  return CHORD_FIELDS.includes(key) && doc.parameters.chordAlpha === 0;
}
function resettable(key, doc) {
  return !fieldHidden(key, doc) && !fieldDisabled(key, doc);
}

export class Controls {
  constructor(container, document, callbacks, groups) {
    this.container = container;
    this.document = document;
    this.callbacks = callbacks;
    this.listeners = new AbortController();
    this.fields = [];
    this.groups = new Map();
    this.rangeDrag = null;
    for (const type of ['pointerup', 'pointercancel'])
      this.on(window, type, ({ pointerId }) => {
        const drag = this.rangeDrag;
        if (!drag || drag.pointerId !== pointerId) return;
        if (!drag.retired) this.rangeDrag = null;
        else
          setTimeout(() => {
            // The browser can dispatch the final range change on pointer release.
            if (this.rangeDrag === drag) this.rangeDrag = null;
          }, 0);
      });
    this.build(groups);
  }
  retireRangeDrag() {
    if (this.rangeDrag) this.rangeDrag.retired = true;
  }
  on(element, name, handler) {
    element.addEventListener(name, handler, { signal: this.listeners.signal });
  }
  build(groups) {
    const basic = document.createElement('section');
    basic.className = 'essentials';
    const advanced = document.createElement('h3');
    advanced.className = 'eyebrow';
    advanced.textContent = 'Advanced';
    this.container.append(basic, advanced);
    for (const [section, label] of Object.entries(SECTIONS)) {
      const details = document.createElement('details');
      details.className = 'control-group';
      details.open = groups[section] === true;
      const summary = document.createElement('summary');
      summary.textContent = label;
      const reset = document.createElement('button');
      reset.type = 'button';
      reset.textContent = 'Reset ' + label;
      const group = { details, reset, keys: [] };
      this.groups.set(section, group);
      this.on(reset, 'click', () =>
        this.callbacks.resetGroup(
          label,
          Object.fromEntries(
            group.keys
              .filter((key) => resettable(key, this.document))
              .map((key) => [key, DEFAULTS[key]])
          )
        )
      );
      details.append(summary, reset);
      this.on(details, 'toggle', () => this.callbacks.group(section, details.open));
      this.container.append(details);
    }
    for (const [key, title, section, unit = ''] of FIELDS) {
      const spec = PARAMETERS[key];
      const id = key + 'Control';
      const row = document.createElement('div');
      row.className = 'control';
      const head = document.createElement('div');
      head.className = 'control__head';
      const label = document.createElement(spec.kind === 'choice' ? 'span' : 'label');
      label.className = 'control__label';
      if (spec.kind === 'choice') label.id = key + 'Label';
      else /** @type {HTMLLabelElement} */ (label).htmlFor = id;
      label.textContent = title;
      const reset = document.createElement('button');
      reset.type = 'button';
      reset.className = 'control__reset';
      reset.innerHTML = RESET_ICON;
      reset.setAttribute('aria-label', 'Reset ' + title);
      reset.title = 'Reset ' + title;
      const change = (value, finish = true) => this.callbacks.change(key, value, finish, title);
      const resetValue = () => change(DEFAULTS[key]);
      this.on(reset, 'click', resetValue);
      head.append(label);
      row.append(head);
      let input, numeric, auto;
      if (spec.kind === 'number') {
        head.classList.add('control__head--number');
        numeric = document.createElement('input');
        numeric.type = 'number';
        numeric.className = 'control__value';
        numeric.setAttribute('aria-label', title + ' value');
        this.on(numeric, 'change', () => this.numeric(key, numeric, change));
        this.on(numeric, 'keydown', (event) => {
          if (event.isComposing || event.defaultPrevented) return;
          const { parameters, rangeMode } = this.document;
          if (
            cancelNumberEdit(event, numeric, String(displayValue(key, parameters[key], rangeMode)))
          )
            return;
          if (event.key !== 'Enter') return;
          event.preventDefault();
          this.numeric(key, numeric, change);
          input.focus();
        });
        const suffix = document.createElement('span');
        suffix.className = 'control__unit';
        suffix.textContent = unit.trim();
        if (unit) {
          suffix.id = key + 'Unit';
          numeric.setAttribute('aria-describedby', suffix.id);
        } else suffix.setAttribute('aria-hidden', 'true');
        head.append(numeric, suffix, reset);
        input = document.createElement('input');
        input.type = 'range';
        const restoreRetiredDrag = () => {
          if (this.rangeDrag?.input !== input || !this.rangeDrag.retired) return false;
          const { parameters, rangeMode } = this.document;
          input.value = String(displayValue(key, parameters[key], rangeMode));
          return true;
        };
        this.on(input, 'pointerdown', ({ pointerId }) => {
          this.rangeDrag = { input, pointerId, retired: false };
          this.callbacks.begin(title);
        });
        this.on(input, 'pointercancel', () => {
          if (!restoreRetiredDrag()) this.callbacks.cancel();
        });
        const keys = new Set();
        this.on(input, 'keydown', (event) => {
          if (
            ADJUST_KEYS.includes(event.key) &&
            !event.defaultPrevented &&
            !event.isComposing &&
            !event.ctrlKey &&
            !event.metaKey &&
            !event.altKey
          ) {
            if (this.rangeDrag?.input === input) this.rangeDrag = null;
            keys.add(event.code);
            this.callbacks.begin(title);
          }
        });
        this.on(input, 'keyup', (event) => {
          if (keys.delete(event.code) && !keys.size) this.callbacks.commit();
        });
        this.on(input, 'input', () => {
          if (!restoreRetiredDrag())
            change(fromDisplay(key, input.value, this.document.rangeMode), false);
        });
        this.on(input, 'change', () => {
          if (!restoreRetiredDrag() && !keys.size) this.callbacks.commit();
        });
        this.on(input, 'blur', () => {
          keys.clear();
          this.callbacks.commit();
        });
        this.on(input, 'dblclick', resetValue);
      } else if (spec.kind === 'choice') {
        input = document.createElement('div');
        input.className = 'segmented';
        input.setAttribute('role', 'group');
        input.setAttribute('aria-labelledby', label.id);
        for (const value of spec.options) {
          const button = document.createElement('button');
          button.type = 'button';
          button.dataset.value = value;
          button.textContent = value[0].toUpperCase() + value.slice(1);
          this.on(button, 'click', () => change(value));
          input.append(button);
        }
        head.append(reset);
      } else {
        input = document.createElement('input');
        input.type = spec.kind === 'boolean' ? 'checkbox' : 'color';
        if (spec.kind === 'boolean') {
          this.on(input, 'change', () => change(input.checked));
          head.append(input, reset);
        } else {
          this.on(input, 'input', () => change(input.value, false));
          this.on(input, 'change', () => this.callbacks.commit());
          auto = document.createElement('button');
          auto.type = 'button';
          auto.textContent = 'Auto';
          auto.dataset.autoColor = '';
          this.on(auto, 'click', () => change('auto'));
          head.append(auto, reset);
        }
      }
      input.id = id;
      if (spec.kind !== 'boolean') row.append(input);
      if (spec.kind === 'color') {
        this.contrastNote = document.createElement('p');
        this.contrastNote.id = CONTRAST_NOTE_ID;
        this.contrastNote.className = 'note';
        this.contrastNote.hidden = true;
        row.append(this.contrastNote);
      }
      if (key === 'chordAlpha') {
        this.chordHint = document.createElement('p');
        this.chordHint.id = CHORD_HINT_ID;
        this.chordHint.className = 'note';
        this.chordHint.hidden = true;
        this.chordHint.textContent = 'Chord settings are available when Chord opacity is above 0.';
        row.append(this.chordHint);
      }
      if (key === 'glow') {
        const note = document.createElement('p');
        note.className = 'note';
        note.textContent = 'Glow can reduce frame rate.';
        row.append(note);
      }
      if (section === null) basic.append(row);
      else {
        const group = this.groups.get(section);
        group.details.append(row);
        group.keys.push(key);
      }
      this.fields.push({ key, row, input, numeric, auto, reset, unit });
    }
  }
  numeric(key, input, change) {
    const doc = this.document;
    const number = readNumber(input);
    const value = Number.isFinite(number)
      ? fromDisplay(key, number, doc.rangeMode)
      : doc.parameters[key];
    input.value = String(displayValue(key, value, doc.rangeMode));
    if (value !== doc.parameters[key]) change(value);
  }
  sync() {
    const doc = this.document;
    const focused = document.activeElement;
    const rangeChanged = this.lastRange !== doc.rangeMode;
    let fallback;
    for (const { key, row, input, numeric, auto, reset, unit } of this.fields) {
      const spec = PARAMETERS[key];
      const value = doc.parameters[key];
      const hidden = fieldHidden(key, doc);
      const disabled = fieldDisabled(key, doc);
      if ((hidden || disabled) && row.contains(focused))
        fallback = hidden
          ? row.closest('details')?.querySelector('summary')
          : document.getElementById('chordAlphaControl');
      setProperty(row, 'hidden', hidden);
      setProperty(reset, 'disabled', disabled);
      if (CHORD_FIELDS.includes(key)) {
        const hint = disabled ? CHORD_HINT_ID : null;
        setAttribute(input, 'aria-describedby', hint);
        setAttribute(reset, 'aria-describedby', hint);
        if (numeric) {
          const description = [unit ? key + 'Unit' : null, hint].filter(Boolean).join(' ');
          setAttribute(numeric, 'aria-describedby', description || null);
        }
      }
      if (spec.kind === 'number') {
        if (rangeChanged) {
          for (const [name, bound] of Object.entries(rangeBounds(key, doc.rangeMode))) {
            setProperty(input, name, String(bound));
            setProperty(numeric, name, String(bound));
          }
        }
        const display = displayValue(key, value, doc.rangeMode);
        setProperty(input, 'value', String(display));
        if (numeric !== focused) setProperty(numeric, 'value', String(display));
        setProperty(input, 'disabled', disabled);
        setProperty(numeric, 'disabled', disabled);
        setAttribute(input, 'aria-valuetext', display + unit);
      } else if (spec.kind === 'choice') {
        for (const button of input.children) setPressed(button, button.dataset.value === value);
      } else if (spec.kind === 'boolean') {
        setProperty(input, 'checked', value);
        setProperty(input, 'disabled', disabled);
      } else {
        const { background, foreground } = PALETTES[doc.appearance];
        setProperty(input, 'value', value === 'auto' ? foreground : value);
        setPressed(auto, value === 'auto');
        const ratio = value === 'auto' ? Infinity : contrast(value, background);
        const low = ratio < MIN_CONTRAST;
        if (low)
          setText(
            this.contrastNote,
            `Low contrast against the ${doc.appearance} background · ${ratio.toFixed(1)}:1`
          );
        setProperty(this.contrastNote, 'hidden', !low);
        setAttribute(input, 'aria-describedby', low ? CONTRAST_NOTE_ID : null);
      }
    }
    this.lastRange = doc.rangeMode;
    setProperty(this.chordHint, 'hidden', doc.parameters.chordAlpha !== 0);
    for (const { keys, reset } of this.groups.values())
      setProperty(reset, 'disabled', !keys.some((key) => resettable(key, doc)));
    // Undo can hide or disable a focused dependent control. Keep focus on
    // its setting or enclosing group, visibly and without stealing other focus.
    if (
      fallback &&
      (document.activeElement === focused || document.activeElement === document.body)
    )
      fallback.focus();
  }
  destroy() {
    this.listeners.abort();
    this.container.replaceChildren();
  }
}
