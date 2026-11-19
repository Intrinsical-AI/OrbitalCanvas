export function cancelled() {
  return new DOMException('Recording cancelled', 'AbortError');
}

/**
 * @param {string} message
 * @param {string[]} [details] One line per rejected encoder configuration, for diagnosis.
 */
export function unavailable(message, details = []) {
  return Object.assign(new Error(message), { code: 'CAPTURE_UNAVAILABLE', details });
}
