import {
  PARAMETERS,
  DEFAULTS,
  rangeBounds,
  displayValue,
  fromDisplay,
} from '../model/parameters.js';
import { setAttribute, setProperty, setPressed } from './dom.js';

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
  ['maxRings', 'Ring budget', 'form'],
  ['ringCount', 'Ring count', 'form'],
  ['edgeFrequency', 'Chord change rate', 'motion', ' ms'],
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
const CHORD_FIELDS = ['lineWidth', 'chromaticChords', 'edgeFrequency'];
const CHORD_HINT_ID = 'chordSettingsHint';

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
    this.build(groups);
  }
  on(element, name, handler) {
    element.addEventListener(name, handler, { signal: this.listeners.signal });
  }
  build(groups) {
    const basic = document.createElement('section');
    basic.className = 'essentials';
    this.container.append(basic);
    for (const [section, label] of Object.entries(SECTIONS)) {
      const details = document.createElement('details');
      details.className = 'control-group';
      details.open = groups[section] === true;
      const summary = document.createElement('summary');
      summary.textContent = label + ' · Advanced';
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
      else label.htmlFor = id;
      label.textContent = title;
      const reset = document.createElement('button');
      reset.type = 'button';
      reset.className = 'control__reset';
      reset.textContent = '↺';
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
          if (event.key === 'Enter' && !event.isComposing && !event.defaultPrevented) {
            this.numeric(key, numeric, change);
            numeric.blur();
            input.focus();
          }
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
        this.on(input, 'pointerdown', () => this.callbacks.begin(title));
        this.on(input, 'pointercancel', () => this.callbacks.cancel());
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
            keys.add(event.code);
            this.callbacks.begin(title);
          }
        });
        this.on(input, 'keyup', (event) => {
          if (keys.delete(event.code) && !keys.size) this.callbacks.commit();
        });
        this.on(input, 'input', () =>
          change(fromDisplay(key, input.value, this.document.rangeMode), false)
        );
        this.on(input, 'change', () => {
          if (!keys.size) this.callbacks.commit();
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
    const value =
      !input.value.trim() || !Number.isFinite(Number(input.value))
        ? doc.parameters[key]
        : fromDisplay(key, input.value, doc.rangeMode);
    input.value = String(displayValue(key, value, doc.rangeMode));
    if (value !== doc.parameters[key]) change(value);
  }
  sync() {
    const doc = this.document;
    const focused = document.activeElement;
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
        const bounds = rangeBounds(key, doc.rangeMode);
        const display = displayValue(key, value, doc.rangeMode);
        for (const field of [input, numeric]) {
          for (const [name, bound] of Object.entries(bounds))
            setProperty(field, name, String(bound));
          if (document.activeElement !== field || field === input)
            setProperty(field, 'value', String(display));
          setProperty(field, 'disabled', disabled);
        }
        setAttribute(input, 'aria-valuetext', display + unit);
      } else if (spec.kind === 'choice') {
        for (const button of input.children) setPressed(button, button.dataset.value === value);
      } else if (spec.kind === 'boolean') {
        setProperty(input, 'checked', value);
        setProperty(input, 'disabled', disabled);
      } else {
        setProperty(
          input,
          'value',
          value === 'auto' ? (doc.appearance === 'light' ? '#000000' : '#ffffff') : value
        );
        setPressed(auto, value === 'auto');
      }
    }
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
