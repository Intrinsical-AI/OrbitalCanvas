import {
  DEFAULTS,
  PARAMETERS,
  RANGE_MODES,
  displayValue,
  fromDisplay,
} from '../model/parameters.js';
import {
  APPEARANCES,
  CAMERA_DEFAULTS,
  CAMERA_MODES,
  cameraToDisplay,
  cameraFromDisplay,
  VIEWS,
  defaultDocument,
  validateDocument,
} from '../model/document.js';
import { parseJson } from '../model/json.js';
import { capturePreferences } from '../capture/spec.js';

const DOCUMENT_KEY = 'orbital-canvas:document:v2';
const PREFERENCES_KEY = 'orbital-canvas:preferences:v2';
/** @type {Array<[name: string, key: 'view' | 'rangeMode' | 'appearance', options: readonly string[]]>} */
const linkOptions = [
  ['view', 'view', VIEWS],
  ['range', 'rangeMode', RANGE_MODES],
  ['appearance', 'appearance', APPEARANCES],
];
const orbitalNumbers = ['yaw', 'pitch', 'zoom'];
const cameraNumbers = Object.keys(CAMERA_DEFAULTS).filter(
  (key) => typeof CAMERA_DEFAULTS[key] === 'number'
);
const optionalParameters = new Set(['fadeDuration', 'continuousChords']);
const linkParameters = Object.keys(PARAMETERS).filter((key) => key !== 'spawnMode');
const linkKeys = new Set([
  'v',
  ...linkOptions.map(([name]) => name),
  'spawn',
  ...linkParameters,
  ...cameraNumbers,
  'orbit',
  'mode',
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
    if (optionalParameters.has(key) && value === DEFAULTS[key]) continue;
    params.set(
      key,
      PARAMETERS[key].kind === 'boolean'
        ? value
          ? '1'
          : '0'
        : String(displayValue(key, value, doc.rangeMode))
    );
  }
  for (const key of cameraNumbers) {
    const value = doc.camera[key];
    if (!orbitalNumbers.includes(key) && value === CAMERA_DEFAULTS[key]) continue;
    params.set(key, String(cameraToDisplay(key, value)));
  }
  params.set('orbit', doc.camera.autoOrbit ? '1' : '0');
  if (doc.camera.mode !== CAMERA_DEFAULTS.mode) params.set('mode', doc.camera.mode);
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
  const input = { parameters: {}, camera: {} };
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
    input.camera[key] = cameraFromDisplay(key, linkNumber(key, params.get(key)));
  }
  if (params.has('orbit'))
    input.camera.autoOrbit = linkChoice('orbit', params.get('orbit'), ['0', '1']) === '1';
  if (params.has('mode')) input.camera.mode = linkChoice('mode', params.get('mode'), CAMERA_MODES);
  return validateDocument(input);
}

function preserveStoredValue(storage, storageKey, raw) {
  for (let index = 1; ; index++) {
    const key = `${storageKey}:recovery:${index}`;
    const existing = storage.getItem(key);
    if (existing === raw) return key;
    if (existing !== null) continue;
    storage.setItem(key, raw);
    if (storage.getItem(key) !== raw) throw new Error('Could not verify the recovery copy.');
    return key;
  }
}

function decodeStoredDocument(saved) {
  if (saved?.version !== 2) throw new Error('Unsupported saved document format.');
  const { version: _version, ...document } = saved;
  return validateDocument(document);
}

export function loadDocument(hash, appearance, storage) {
  let base;
  let error;
  try {
    base = (storage ?? localStorage).getItem(DOCUMENT_KEY);
  } catch (e) {
    error = `Could not read saved composition: ${e.message}`;
  }
  if (hash) {
    try {
      return { document: decodeDocument(hash), source: 'link', base, error };
    } catch (e) {
      error = e.message;
    }
  } else if (typeof base === 'string') {
    try {
      return { document: decodeStoredDocument(parseJson(base)), source: 'storage', base };
    } catch (e) {
      error = `Saved composition could not be opened: ${e.message} Original data is retained for recovery.`;
    }
  }
  return { document: defaultDocument(appearance), source: 'defaults', base, error };
}

/** Missing fields can get defaults. Provided values must survive normalization. */
function retainsFields(original, normalized) {
  if (!original || typeof original !== 'object') return original === normalized;
  if (
    !normalized ||
    typeof normalized !== 'object' ||
    Array.isArray(original) !== Array.isArray(normalized)
  )
    return false;
  return Object.keys(original).every(
    (key) => Object.hasOwn(normalized, key) && retainsFields(original[key], normalized[key])
  );
}

/** Before an authored save, preserve unreadable or lossy originals byte for byte. */
function store(key, value, normalize, storage, base) {
  try {
    const target = storage ?? localStorage;
    const serialized = JSON.stringify(normalize(value));
    const saved = target.getItem(key);
    if (key === DOCUMENT_KEY && saved !== base)
      throw new Error(
        'The saved composition changed. Copy a link to keep your edits before reloading.'
      );
    let recoveryKey = null;
    if (saved !== null) {
      let retained = false;
      try {
        const parsed = parseJson(saved);
        retained = retainsFields(parsed, normalize(parsed));
      } catch {
        // Keep the original text below if it cannot be normalized.
      }
      if (!retained) recoveryKey = preserveStoredValue(target, key, saved);
    }
    if (target.getItem(key) !== saved)
      throw new Error('Saved data changed while preparing to write it.');
    target.setItem(key, serialized);
    return { ok: true, recoveryKey, ...(key === DOCUMENT_KEY && { base: serialized }) };
  } catch (error) {
    return { ok: false, error: error.message, base: undefined, recoveryKey: undefined };
  }
}
export const storeDocument = (document, base, storage) =>
  store(
    DOCUMENT_KEY,
    { version: 2, ...document },
    (saved) => ({ version: 2, ...decodeStoredDocument(saved) }),
    storage,
    base
  );
export const storePreferences = (preferences, storage) =>
  store(PREFERENCES_KEY, preferences, normalizePreferences, storage, undefined);

function normalizePreferences(saved) {
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) saved = {};
  return {
    shortcuts: saved.shortcuts !== false,
    diagnostics: saved.diagnostics === true,
    groups:
      saved.groups && typeof saved.groups === 'object' && !Array.isArray(saved.groups)
        ? Object.fromEntries(
            Object.entries(saved.groups).filter(([, open]) => typeof open === 'boolean')
          )
        : {},
    capture: capturePreferences(saved.capture),
  };
}

export function readPreferences(storage) {
  try {
    return normalizePreferences(
      parseJson((storage ?? localStorage).getItem(PREFERENCES_KEY) ?? 'null')
    );
  } catch {
    return normalizePreferences(null);
  }
}
