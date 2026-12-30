export function invalid(path, message) {
  throw Object.assign(new Error(message), { path });
}

const pointer = (key) => '/' + key.replaceAll('~', '~0').replaceAll('/', '~1');
export const errorPath = (path, error) => path + (error.fields ?? []).map(pointer).join('');

export function checkFields(value, fields, path) {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    invalid(path || '/', 'Expected a JSON object.');
  for (const key of Object.keys(value)) {
    if (!fields.includes(key)) invalid(path + pointer(key), `Unknown field "${key}".`);
  }
}
