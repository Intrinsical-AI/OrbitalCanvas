/** Firefox rounds valueAsNumber even when the field retains the exact decimal string. */
export const readNumber = (input) => (input.value === '' ? NaN : Number(input.value));

/** Synchronize derived UI state without mutating an already-correct DOM. */
export function setProperty(element, key, value) {
  if (element[key] !== value) element[key] = value;
}

export function setAttribute(element, key, value) {
  if (element.getAttribute(key) === value) return;
  if (value === null) element.removeAttribute(key);
  else element.setAttribute(key, value);
}

export const setText = (element, value) => setProperty(element, 'textContent', value);
export const setPressed = (element, active) =>
  setAttribute(element, 'aria-pressed', String(active));

/** Restore unfinished numeric input before the global Escape handler can close its panel. */
export function cancelNumberEdit(event, input, currentValue) {
  if (
    event.key !== 'Escape' ||
    (!event.repeat && input.value === currentValue && !input.validity?.badInput)
  )
    return false;
  event.preventDefault();
  input.value = currentValue;
  return true;
}
