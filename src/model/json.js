const loneSurrogate = /[\uD800-\uDFFF]/u;

/** Decode both stored and submitted JSON before validating model fields. */
export function parseJson(raw) {
  const value = JSON.parse(raw, (key, v) => {
    if (loneSurrogate.test(key) || (typeof v === 'string' && loneSurrogate.test(v)))
      throw new Error('Invalid Unicode in JSON.');
    if (typeof v === 'number' && !Number.isFinite(v)) throw new Error('Non-finite number.');
    return v;
  });
  // JSON.parse keeps only the last occurrence. Compare decoded keys per object.
  const scopes = [];
  for (const [token, key] of raw.matchAll(/("(?:[^"\\]|\\.)*")\s*(:)?|[{}]/g)) {
    if (token === '{') scopes.push(new Set());
    else if (token === '}') scopes.pop();
    else if (token.endsWith(':')) {
      const field = JSON.parse(key);
      if (scopes.at(-1).has(field)) throw new Error('Duplicate JSON field: ' + field);
      scopes.at(-1).add(field);
    }
  }
  return value;
}
