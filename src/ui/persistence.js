import { PARAMETERS, RANGE_MODES, displayValue, fromDisplay } from '../model/parameters.js';
import { APPEARANCES, VIEWS, defaultDocument, validateDocument } from '../model/document.js';
import { capturePreferences } from '../capture/spec.js';

const DOCUMENT_KEY = 'orbital-canvas:document:v2';
const PREFERENCES_KEY = 'orbital-canvas:preferences:v2';
const linkOptions = [
  ['view', 'view', VIEWS],
  ['range', 'rangeMode', RANGE_MODES],
  ['appearance', 'appearance', APPEARANCES],
];
const cameraNumbers = ['yaw', 'pitch', 'zoom'];
const linkParameters = Object.keys(PARAMETERS).filter((key) => key !== 'spawnMode');
const linkKeys = new Set([
  'v',
  ...linkOptions.map(([name]) => name),
  'spawn',
  ...linkParameters,
  ...cameraNumbers,
  'orbit',
]);

function linkNumber(key, value) {
  const number = Number(value);
  if (!value.trim() || !Number.isFinite(number))
    throw new Error(`Invalid link parameter "${key}": expected a finite number.`);
  return number;
}

function linkChoice(key, value, options) {
  if (!options.includes(value))
    throw new Error(`Invalid link parameter "${key}": expected ${options.join(' or ')}.`);
  return value;
}

function decodeParameter(key, value, mode) {
  const spec = PARAMETERS[key];
  if (spec.kind === 'number') return fromDisplay(key, linkNumber(key, value), mode);
  if (spec.kind === 'boolean') return linkChoice(key, value, ['0', '1']) === '1';
  if (spec.kind === 'choice') return linkChoice(key, value, spec.options);
  try {
    return fromDisplay(key, value, mode);
  } catch (error) {
    throw new Error(`Invalid link parameter "${key}": ${error.message}`, { cause: error });
  }
}

/** The current persisted link contains display units; local storage contains internal units. */
export function encodeDocument(doc) {
  const params = new URLSearchParams({ v: '2' });
  for (const [name, key] of linkOptions) params.set(name, doc[key]);
  params.set('spawn', doc.parameters.spawnMode);
  for (const key of linkParameters) {
    const value = doc.parameters[key];
    params.set(
      key,
      PARAMETERS[key].kind === 'boolean'
        ? value
          ? '1'
          : '0'
        : String(displayValue(key, value, doc.rangeMode))
    );
  }
  for (const key of cameraNumbers)
    params.set(key, String(key === 'zoom' ? doc.camera[key] : (doc.camera[key] * 180) / Math.PI));
  params.set('orbit', doc.camera.autoOrbit ? '1' : '0');
  return params.toString();
}

export function decodeDocument(text) {
  const params = new URLSearchParams(text.replace(/^#/, ''));
  const seen = new Set();
  for (const key of params.keys()) {
    if (!linkKeys.has(key)) throw new Error(`Unknown link parameter "${key}".`);
    if (seen.has(key)) throw new Error(`Duplicate link parameter "${key}".`);
    seen.add(key);
  }
  if (params.get('v') !== '2')
    throw new Error('This link uses an unsupported document version. Expected v=2.');
  const input = { version: 2, parameters: {}, camera: {} };
  for (const [name, key, options] of linkOptions)
    if (params.has(name)) input[key] = linkChoice(name, params.get(name), options);
  if (params.has('spawn'))
    input.parameters.spawnMode = linkChoice(
      'spawn',
      params.get('spawn'),
      PARAMETERS.spawnMode.options
    );
  for (const key of linkParameters)
    if (params.has(key))
      input.parameters[key] = decodeParameter(key, params.get(key), input.rangeMode);
  for (const key of cameraNumbers) {
    if (!params.has(key)) continue;
    input.camera[key] = linkNumber(key, params.get(key)) * (key === 'zoom' ? 1 : Math.PI / 180);
  }
  if (params.has('orbit'))
    input.camera.autoOrbit = linkChoice('orbit', params.get('orbit'), ['0', '1']) === '1';
  return validateDocument(input);
}

// The former fixed fade field conveys no authored data. Accept its exact
// recorded constant in existing saved compositions, never an editable value.
function readStoredDocument(raw) {
  const input = JSON.parse(raw);
  if (input?.parameters?.fadeDuration === 1) delete input.parameters.fadeDuration;
  return validateDocument(input);
}

export function loadDocument(hash, appearance, storage) {
  if (hash) {
    try {
      return { document: decodeDocument(hash), source: 'link' };
    } catch (error) {
      return { document: defaultDocument(appearance), source: 'defaults', error: error.message };
    }
  }
  try {
    const saved = (storage ?? localStorage).getItem(DOCUMENT_KEY);
    if (saved !== null) {
      try {
        return { document: readStoredDocument(saved), source: 'storage' };
      } catch (error) {
        return {
          document: defaultDocument(appearance),
          source: 'defaults',
          error: `Saved composition could not be opened: ${error.message} Original data is retained for recovery.`,
        };
      }
    }
  } catch (error) {
    return {
      document: defaultDocument(appearance),
      source: 'defaults',
      error: `Could not read saved composition: ${error.message}`,
    };
  }
  return { document: defaultDocument(appearance), source: 'defaults' };
}

function store(key, value, storage) {
  try {
    (storage ?? localStorage).setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}
/** Never overwrite an unreadable composition without retaining its exact bytes. */
export function storeDocument(document, storage) {
  try {
    const target = storage ?? localStorage;
    const value = JSON.stringify(validateDocument(document));
    const saved = target.getItem(DOCUMENT_KEY);
    let recoveryKey = null;
    if (saved !== null) {
      try {
        readStoredDocument(saved);
      } catch {
        let index = 1;
        for (;;) {
          const key = `${DOCUMENT_KEY}:recovery:${index++}`;
          const existing = target.getItem(key);
          if (existing === saved || existing === null) {
            if (existing === null) target.setItem(key, saved);
            recoveryKey = key;
            break;
          }
        }
      }
    }
    target.setItem(DOCUMENT_KEY, value);
    return { ok: true, recoveryKey };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}
export const storePreferences = (preferences, storage) =>
  store(PREFERENCES_KEY, preferences, storage);

export function readPreferences(storage) {
  let saved;
  try {
    saved = JSON.parse((storage ?? localStorage).getItem(PREFERENCES_KEY) ?? '{}');
  } catch {
    saved = {};
  }
  if (!saved || typeof saved !== 'object') saved = {};
  return {
    shortcuts: saved.shortcuts !== false,
    diagnostics: saved.diagnostics === true,
    groups:
      saved.groups && typeof saved.groups === 'object' && !Array.isArray(saved.groups)
        ? saved.groups
        : {},
    capture: capturePreferences(saved.capture),
  };
}
