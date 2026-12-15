import { describe, expect, it } from 'vitest';
import {
  DEFAULTS,
  PARAMETERS,
  PRESETS,
  presetValues,
  rangeBounds,
  fromDisplay,
  displayValue,
  varyValues,
} from '../src/model/parameters.js';
import { defaultDocument, fieldChanges, validateDocument } from '../src/model/document.js';
import {
  decodeDocument,
  encodeDocument,
  loadDocument,
  readPreferences,
  storeDocument,
  storePreferences,
} from '../src/ui/persistence.js';
import inventory from './fixtures/compositions.json';

const DOC_KEY = 'orbital-canvas:document:v2';
const PREFS_KEY = 'orbital-canvas:preferences:v2';
function storage(entries = {}) {
  const data = new Map(Object.entries(entries));
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
    data,
  };
}

describe('the authored inventory', () => {
  it('preserves the exact baseline defaults, presets, ranges and current document', () => {
    const authored = (parameters) =>
      Object.fromEntries(Object.entries(parameters).filter(([key]) => key !== 'fadeDuration'));
    expect(DEFAULTS).toEqual(authored(inventory.defaults));
    expect(PRESETS).toEqual(inventory.presets);
    expect(defaultDocument()).toEqual({
      ...inventory.document,
      parameters: authored(inventory.document.parameters),
    });
    for (const [key, [safe, experimental]] of Object.entries(inventory.ranges)) {
      expect(rangeBounds(key, 'safe')).toEqual(safe);
      expect(rangeBounds(key, 'experimental')).toEqual(experimental);
    }
  });
  it.each(PRESETS.map((p, i) => [p, inventory.links[i]]))(
    'preserves preset $id and its current link',
    (preset, link) => {
      const document = { ...defaultDocument(), parameters: presetValues(preset) };
      expect(validateDocument(document)).toEqual(document);
      expect(encodeDocument(document)).toBe(link);
      expect(decodeDocument(link).parameters).toEqual(document.parameters);
    }
  );
  it.each(Object.keys(inventory.ranges))('round-trips the complete range of %s', (key) => {
    for (const mode of ['safe', 'experimental']) {
      const { min, max, step } = rangeBounds(key, mode);
      for (const value of [min, min + step, (min + max) / 2, max]) {
        const v = fromDisplay(key, value, mode);
        expect(fromDisplay(key, displayValue(key, v, mode), mode)).toBe(v);
      }
      expect(displayValue(key, fromDisplay(key, max + 10000, mode), mode)).toBe(max);
      expect(displayValue(key, fromDisplay(key, min - 10000, mode), mode)).toBe(min);
    }
  });
  it.each([null, false, [], ['12'], {}, '', ' '])(
    'does not coerce non-numeric display input %j',
    (value) => {
      expect(() => fromDisplay('size', value, 'safe')).toThrow(/numeric parameter "size"/);
    }
  );
  it('keeps degree, percent, seconds and step-grid conversions exact', () => {
    expect(fromDisplay('planeAngle', 90, 'safe')).toBe(Math.PI / 2);
    expect(fromDisplay('innerRatio', 65, 'safe')).toBe(0.65);
    expect(fromDisplay('ringSpacing', 0.5, 'experimental')).toBe(0.005);
    expect(fromDisplay('circleInterval', 0.30000000000000004, 'safe')).toBe(0.3);
    expect(fromDisplay('speed', 0.75, 'safe')).toBe(0.75);
  });
  it.each(['generative', 'static'])(
    'variation changes only active numeric fields in %s',
    (spawnMode) => {
      const parameters = { ...DEFAULTS, spawnMode, color: '#abcdef' };
      for (const mode of ['safe', 'experimental']) {
        for (const rng of [() => 0, () => 0.5, () => 1]) {
          const changed = varyValues(parameters, mode, 0.3, rng);
          expect(Object.keys(changed).sort()).toEqual(
            Object.entries(PARAMETERS)
              .filter(
                ([, spec]) =>
                  spec.kind === 'number' && (!spec.spawnMode || spec.spawnMode === spawnMode)
              )
              .map(([key]) => key)
              .sort()
          );
          const document = validateDocument({
            ...defaultDocument(),
            rangeMode: mode,
            parameters: { ...parameters, ...changed },
          });
          expect(document.parameters.color).toBe('#abcdef');
          for (const [key, v] of Object.entries(changed)) expect(document.parameters[key]).toBe(v);
        }
      }
    }
  );
});

describe('current document persistence', () => {
  it('converts the fixed fade constant once, after preserving the original bytes', () => {
    const historical = structuredClone(inventory.document);
    historical.parameters.numPoints = 88;
    historical.camera.zoom = 1.6;
    const raw = JSON.stringify(historical, null, 2);
    const recovery = DOC_KEY + ':recovery:2';
    const store = storage({ [DOC_KEY]: raw, [DOC_KEY + ':recovery:1']: 'earlier recording' });
    const writes = [];
    const setItem = store.setItem;
    store.setItem = (key, value) => {
      writes.push(key);
      setItem(key, value);
    };
    const converted = structuredClone(historical);
    delete converted.parameters.fadeDuration;
    const expected = { document: validateDocument(converted), source: 'storage' };

    expect(loadDocument('#v=2&numPoints=24', 'dark', store)).toMatchObject({
      document: { parameters: { numPoints: 24 } },
      source: 'link',
    });
    expect(writes).toEqual([]);
    expect(store.data.get(DOC_KEY)).toBe(raw);
    expect(loadDocument('', 'dark', store)).toEqual(expected);
    expect(JSON.parse(store.data.get(DOC_KEY))).toEqual(converted);
    expect(store.data.get(recovery)).toBe(raw);
    expect(store.data.get(DOC_KEY + ':recovery:1')).toBe('earlier recording');
    expect(loadDocument('', 'dark', store)).toEqual(expected);
    expect(writes).toEqual([recovery, DOC_KEY]);
  });

  it.each(['recovery', 'document'])('opens the composition when the %s write fails', (stage) => {
    const historical = structuredClone(inventory.document);
    historical.parameters.numPoints = 88;
    const raw = JSON.stringify(historical);
    const store = storage({ [DOC_KEY]: raw });
    const setItem = store.setItem;
    store.setItem = (key, value) => {
      if ((key === DOC_KEY ? 'document' : 'recovery') === stage) throw new Error('Quota exceeded');
      setItem(key, value);
    };

    expect(loadDocument('', 'dark', store)).toMatchObject({
      document: { parameters: { numPoints: 88 } },
      source: 'storage',
      error: expect.stringContaining('Quota exceeded'),
    });
    expect(store.data.get(DOC_KEY)).toBe(raw);
    if (stage === 'document') expect(store.data.get(DOC_KEY + ':recovery:1')).toBe(raw);

    store.setItem = setItem;
    delete historical.parameters.fadeDuration;
    expect(loadDocument('', 'dark', store)).toEqual({
      document: validateDocument(historical),
      source: 'storage',
    });
    expect(store.data).toEqual(
      new Map([
        [DOC_KEY, JSON.stringify(historical)],
        [DOC_KEY + ':recovery:1', raw],
      ])
    );
  });

  it.each([
    ['conversion', (store) => loadDocument('', 'dark', store)],
    ['save', (store) => storeDocument(defaultDocument(), store)],
  ])('preserves a composition saved by another tab during %s recovery', (_, write) => {
    const raw = JSON.stringify(inventory.document);
    const newer = defaultDocument('light');
    newer.parameters.numPoints = 33;
    const store = storage({ [DOC_KEY]: raw });
    const setItem = store.setItem;
    store.setItem = (key, value) => {
      setItem(key, value);
      if (key === DOC_KEY + ':recovery:1') setItem(DOC_KEY, JSON.stringify(newer));
    };

    expect(write(store)).toMatchObject({ error: expect.stringContaining('changed') });
    expect(store.data.get(DOC_KEY)).toBe(JSON.stringify(newer));
    expect(store.data.get(DOC_KEY + ':recovery:1')).toBe(raw);
  });

  it('retains all parameters, camera and appearance including Experimental maxima', () => {
    const doc = defaultDocument('light');
    doc.rangeMode = 'experimental';
    doc.view = '2d';
    Object.assign(doc.parameters, {
      spawnMode: 'static',
      numPoints: 240,
      ringSpacing: 0.005,
      ringCount: 48,
      color: '#123456',
      glow: true,
      chromaticChords: true,
    });
    doc.camera = { yaw: 1.2, pitch: -0.3, zoom: 2, autoOrbit: false };
    const decoded = decodeDocument(encodeDocument(doc));
    expect(decoded.parameters).toEqual(doc.parameters);
    expect(decoded.view).toBe(doc.view);
    expect(decoded.rangeMode).toBe(doc.rangeMode);
    expect(decoded.appearance).toBe(doc.appearance);
    for (const key of ['yaw', 'pitch', 'zoom'])
      expect(decoded.camera[key]).toBeCloseTo(doc.camera[key], 12);
    expect(decoded.camera.autoOrbit).toBe(false);
  });
  it.each(['', '#view=3d', '#v=1', '#v=3'])('rejects unsupported document format %s', (link) =>
    expect(() => decodeDocument(link)).toThrow(/version/)
  );
  it.each([
    'speed=NaN',
    'speed=',
    'zoom=Infinity',
    'glow=perhaps',
    'appearance=blue',
    'color=red',
    'shape=toString',
    'spawn=nope',
    'range=other',
    'view=4d',
    'orbit=maybe',
    'pitch=not-a-number',
  ])('identifies invalid known field %s', (field) =>
    expect(() => decodeDocument('#v=2&' + field)).toThrow(
      `Invalid link parameter "${field.split('=')[0]}":`
    )
  );
  it.each([
    ['numpoints=40', 'Unknown link parameter "numpoints".'],
    ['fadeDuration=2', 'Unknown link parameter "fadeDuration".'],
    ['numPoints=24&numPoints=118', 'Duplicate link parameter "numPoints".'],
    ['v=2', 'Duplicate link parameter "v".'],
  ])('rejects noncanonical link fields %s', (fragment, message) => {
    expect(() => decodeDocument('#v=2&' + fragment)).toThrow(message);
  });
  it('bounds finite values and retains the canonical stored document fields', () => {
    const doc = decodeDocument('#v=2&numPoints=9999&pitch=1000&zoom=99');
    expect(doc.parameters.numPoints).toBe(128);
    expect(doc.camera.zoom).toBe(3);
    expect(doc.camera.pitch).toBeCloseTo((89 * Math.PI) / 180, 12);
    expect(() =>
      validateDocument({ ...doc, parameters: { ...doc.parameters, unknown: 1 } })
    ).toThrow(/unknown.*"unknown"/i);
    expect(() =>
      validateDocument({ ...doc, parameters: { ...doc.parameters, fadeDuration: 4 } })
    ).toThrow(/fadeDuration/);
    expect(decodeDocument('#v=2&color=%23FFFFFF').parameters.color).toBe('#ffffff');
    expect(decodeDocument('#v=2&color=auto').parameters.color).toBe('auto');
  });
  it('rejects unknown and invalid authored fields atomically, regardless of range changes', () => {
    const doc = defaultDocument();
    for (const range of [{}, { rangeMode: 'experimental' }]) {
      expect(() => fieldChanges(doc, { ...range, parameters: { numPoint: 30 } })).toThrow(
        /numPoint/
      );
      expect(() => fieldChanges(doc, { ...range, parameters: { size: null } })).toThrow(
        /numeric parameter/
      );
      expect(() => fieldChanges(doc, { ...range, camera: { yawn: 1 } })).toThrow(/yawn/);
    }
    expect(doc).toEqual(defaultDocument());
    expect(() => validateDocument({ version: 2, parameters: null })).toThrow(/parameter/);
  });
  it('interprets display units after selecting the range, regardless of key order', () => {
    const link = '#v=2&view=2d&numPoints=180&planeAngle=45&innerRatio=30&ringSpacing=8&orbit=0';
    const safe = decodeDocument(link);
    const experimental = decodeDocument(link + '&range=experimental');
    expect(safe.parameters.numPoints).toBe(128);
    expect(experimental.parameters).toMatchObject({
      numPoints: 180,
      planeAngle: Math.PI / 4,
      innerRatio: 0.3,
      ringSpacing: 0.08,
    });
    expect(experimental.camera.autoOrbit).toBe(false);
    expect(experimental.view).toBe('2d');
  });
  it.each(['yaw', 'pitch', 'zoom', 'autoOrbit'])('rejects null camera field %s', (key) =>
    expect(() => validateDocument({ ...defaultDocument(), camera: { [key]: null } })).toThrow(
      /camera/
    )
  );
  it('prefers valid links, then storage, then system-aware defaults', () => {
    const saved = defaultDocument('light');
    saved.parameters.numPoints = 12;
    const store = storage({ [DOC_KEY]: JSON.stringify(saved) });
    expect(loadDocument('', 'dark', store)).toEqual({ document: saved, source: 'storage' });
    expect(loadDocument('#v=2&numPoints=24', 'dark', store).document.parameters.numPoints).toBe(24);
    expect(loadDocument('#v=1', 'dark', store)).toMatchObject({
      document: defaultDocument(),
      source: 'defaults',
      error: expect.any(String),
    });
    expect(store.data.get(DOC_KEY)).toBe(JSON.stringify(saved));
  });
  it.each([
    ['numPoints=40&size=bad', 'Invalid link parameter "size": expected a finite number.'],
    ['numPoints=40&numpoints=12', 'Unknown link parameter "numpoints".'],
    ['numPoints=40&numPoints=12', 'Duplicate link parameter "numPoints".'],
  ])('rejects %s atomically without replacing saved data', (fragment, error) => {
    const saved = defaultDocument();
    saved.parameters.numPoints = 12;
    const store = storage({ [DOC_KEY]: JSON.stringify(saved) });
    expect(loadDocument('#v=2&' + fragment, 'light', store)).toEqual({
      document: defaultDocument('light'),
      source: 'defaults',
      error,
    });
    expect(store.data.get(DOC_KEY)).toBe(JSON.stringify(saved));
  });
  it('keeps current storage keys and writes only validated current snapshots', () => {
    const store = storage();
    const doc = defaultDocument();
    expect(storeDocument(doc, store)).toEqual({ ok: true, recoveryKey: null });
    expect(JSON.parse(store.data.get(DOC_KEY))).toEqual(doc);
    const prefs = readPreferences(store);
    prefs.capture.resolution = 'feed';
    expect(storePreferences(prefs, store)).toBe(true);
    expect(JSON.parse(store.data.get(PREFS_KEY))).toEqual(prefs);
    expect(readPreferences(store)).toEqual(prefs);
  });
  it.each(['null', '[]', '{"version":1}', 'broken'])(
    'invalid saved document %s uses defaults without writing',
    (value) => {
      const store = storage({ [DOC_KEY]: value });
      const loaded = loadDocument('', 'light', store);
      expect(loaded.document).toEqual(defaultDocument('light'));
      expect(loaded.error).toContain('Saved composition could not be opened');
      expect(store.data.get(DOC_KEY)).toBe(value);
      const saved = storeDocument(defaultDocument('light'), store);
      expect(saved).toEqual({ ok: true, recoveryKey: DOC_KEY + ':recovery:1' });
      expect(store.data.get(saved.recoveryKey)).toBe(value);
      expect(JSON.parse(store.data.get(DOC_KEY))).toEqual(defaultDocument('light'));
    }
  );
  it('never overwrites unreadable bytes when backup fails, or replaces an older recovery', () => {
    const original = 'unreadable';
    const store = storage({ [DOC_KEY]: original, [DOC_KEY + ':recovery:1']: 'earlier' });
    const blocked = {
      ...store,
      setItem() {
        throw new Error('quota');
      },
    };
    expect(storeDocument(defaultDocument(), blocked)).toEqual({ ok: false, error: 'quota' });
    expect(store.data.get(DOC_KEY)).toBe(original);
    const result = storeDocument(defaultDocument(), store);
    expect(result).toEqual({ ok: true, recoveryKey: DOC_KEY + ':recovery:2' });
    expect(store.data.get(DOC_KEY + ':recovery:1')).toBe('earlier');
    expect(store.data.get(result.recoveryKey)).toBe(original);
  });
  it('handles blocked storage and validates preferences independently', () => {
    const blocked = {
      getItem() {
        throw new Error('blocked');
      },
      setItem() {
        throw new Error('blocked');
      },
    };
    expect(storeDocument(defaultDocument(), blocked)).toMatchObject({
      ok: false,
      error: 'blocked',
    });
    expect(loadDocument('', 'light', blocked).document).toEqual(defaultDocument('light'));
    expect(readPreferences(blocked)).toEqual(readPreferences(storage()));
    expect(
      readPreferences(
        storage({
          [PREFS_KEY]: '{"shortcuts":false,"capture":{"fps":999,"duration":999,"format":"av1"}}',
        })
      )
    ).toMatchObject({
      shortcuts: false,
      capture: { format: 'share', resolution: 'screen', fps: 30, duration: 999 },
    });
  });
});
