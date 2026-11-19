import { afterEach, expect, it, vi } from 'vitest';
import { CONTROLS } from '../src/core/config.js';
import { Controls } from '../src/ui/controls.js';
import { defaultDocument } from '../src/ui/permalink.js';

afterEach(() => vi.unstubAllGlobals());

function numericControl(key) {
  const control = Object.create(Controls.prototype);
  control.document = defaultDocument();
  control.callbacks = {
    change: vi.fn((changed, value) => {
      control.document.parameters[changed] = value;
    }),
  };
  return { control, spec: CONTROLS.find((entry) => entry.key === key) };
}

it.each([
  ['numPoints', '9999', '128', 128],
  ['numPoints', '-1', '3', 3],
  ['size', '3.26', '3.5', 3.5],
  ['planeAngle', '17.4', '17', (17 * Math.PI) / 180],
])('normalizes a committed %s field before it loses focus', (key, typed, shown, value) => {
  const { control, spec } = numericControl(key);
  const input = { value: typed };
  control.numeric(spec, input);
  expect(input.value).toBe(shown);
  expect(control.document.parameters[key]).toBeCloseTo(value, 12);
  expect(control.callbacks.change).toHaveBeenCalledWith(key, value, true);
});

it.each(['', ' ', 'NaN', 'Infinity'])(
  'restores the displayed value after an invalid numeric commit: %s',
  (typed) => {
    const { control, spec } = numericControl('numPoints');
    const input = { value: typed };
    control.numeric(spec, input);
    expect(input.value).toBe('72');
    expect(control.document.parameters.numPoints).toBe(72);
    expect(control.callbacks.change).not.toHaveBeenCalled();
  }
);

it('normalizes a no-op numeric commit without adding an edit', () => {
  const { control, spec } = numericControl('size');
  const input = { value: '3.000' };
  control.numeric(spec, input);
  expect(input.value).toBe('3');
  expect(control.callbacks.change).not.toHaveBeenCalled();
});

function syncedControls() {
  const writes = [];
  const element = (name) => {
    const attributes = new Map();
    return new Proxy(
      {
        hidden: false,
        disabled: false,
        checked: false,
        value: '',
        min: '',
        max: '',
        step: '',
        getAttribute: (key) => attributes.get(key) ?? null,
        setAttribute: (key, value) => {
          writes.push({ name, key, value });
          attributes.set(key, value);
        },
      },
      {
        set(target, key, value) {
          writes.push({ name, key, value });
          target[key] = value;
          return true;
        },
      }
    );
  };
  const control = Object.create(Controls.prototype);
  control.fields = CONTROLS.map((spec) => {
    const input = element(spec.key + ':input');
    if (spec.type === 'select')
      input.children = spec.options.map((option) =>
        Object.assign(element(spec.key + ':' + option.value), { dataset: { value: option.value } })
      );
    return {
      spec,
      row: element(spec.key + ':row'),
      input,
      numeric: element(spec.key + ':numeric'),
      auto: element(spec.key + ':auto'),
    };
  });
  const document = { activeElement: null };
  vi.stubGlobal('document', document);
  const doc = defaultDocument();
  control.sync(doc);
  writes.length = 0;
  return {
    control,
    doc,
    document,
    writes,
    field: (key) => control.fields.find(({ spec }) => spec.key === key),
  };
}

it('avoids unchanged DOM writes and updates only the edited numeric field', () => {
  const { control, doc, writes } = syncedControls();
  control.sync(doc);
  expect(writes).toEqual([]);
  doc.parameters.size = 4;
  control.sync(doc);
  expect(writes).toEqual([
    { name: 'size:input', key: 'value', value: '4' },
    { name: 'size:numeric', key: 'value', value: '4' },
    { name: 'size:input', key: 'aria-valuetext', value: '4.0' },
  ]);
});

it('updates range, visibility, chord dependencies and automatic color when their inputs change', () => {
  const { control, doc, writes, field } = syncedControls();
  doc.rangeMode = 'experimental';
  doc.parameters.spawnMode = 'static';
  doc.parameters.chordAlpha = 0;
  doc.appearance = 'light';
  control.sync(doc);
  expect(field('numPoints').input.max).toBe('240');
  expect(field('numPoints').numeric.max).toBe('240');
  expect(field('ringCount').row.hidden).toBe(false);
  expect(field('maxRings').row.hidden).toBe(true);
  expect(field('lineWidth').input.disabled).toBe(true);
  expect(field('lineWidth').numeric.disabled).toBe(true);
  expect(field('chromaticChords').input.disabled).toBe(true);
  expect(field('edgeFrequency').input.disabled).toBe(true);
  expect(field('color').input.value).toBe('#000000');
  writes.length = 0;
  control.sync(doc);
  expect(writes).toEqual([]);
  doc.parameters.chordAlpha = 0.14;
  doc.parameters.color = '#112233';
  control.sync(doc);
  expect(field('lineWidth').input.disabled).toBe(false);
  expect(field('chromaticChords').input.disabled).toBe(false);
  expect(field('edgeFrequency').input.disabled).toBe(false);
  expect(field('color').input.value).toBe('#112233');
  expect(field('color').auto.getAttribute('aria-pressed')).toBe('false');
});

it('preserves an active numeric draft and catches it up after focus leaves', () => {
  const { control, doc, document, field } = syncedControls();
  const { input, numeric } = field('size');
  document.activeElement = numeric;
  numeric.value = '4.';
  doc.parameters.size = 5;
  control.sync(doc);
  expect(numeric.value).toBe('4.');
  expect(input.value).toBe('5');
  document.activeElement = null;
  control.sync(doc);
  expect(numeric.value).toBe('5');
});
