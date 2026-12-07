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
const linkParameters = Object.keys(PARAMETERS).filter(
  (key) => key !== 'spawnMode' && PARAMETERS[key].kind !== 'fixed'
);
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
    if (saved) return { document: validateDocument(JSON.parse(saved)), source: 'storage' };
  } catch {
    // A blocked or invalid store cannot prevent opening the editor.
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
export const storeDocument = (document, storage) => store(DOCUMENT_KEY, document, storage);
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
