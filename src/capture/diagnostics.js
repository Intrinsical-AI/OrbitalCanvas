import { boundParameter } from '../model/parameters.js';

// Compare authored values, including edits that normalized back to their
// previous value and were therefore absent from the model's change list.
export function diagnostics() {
  const groups = new Map();
  function inspect(document, patch, changes, location) {
    const record = (group, key, requested, implicit = false) => {
      const effective = document[group][key];
      if (
        requested === effective ||
        (typeof requested === 'number' &&
          Math.abs(requested - effective) <= Number.EPSILON * 4 * Math.max(1, Math.abs(requested)))
      )
        return;
      let code = 'normalized';
      if (typeof requested === 'number') {
        if (group === 'parameters')
          code =
            boundParameter(key, requested, document.rangeMode) === requested
              ? 'rounded'
              : 'clamped';
        else code = ['zoom', 'pitch', 'freeZoom'].includes(key) ? 'clamped' : 'wrapped';
      }
      const field = group + '.' + key;
      const id = field + '/' + code;
      if (!groups.has(id)) groups.set(id, { code, field, count: 0, examples: [] });
      const warning = groups.get(id);
      warning.count++;
      if (warning.examples.length < 3)
        warning.examples.push({ ...location, requested, effective, ...(implicit && { implicit }) });
    };
    for (const group of ['parameters', 'camera']) {
      for (const [key, value] of Object.entries(patch[group] ?? {})) record(group, key, value);
    }
    for (const { group, key, before } of changes)
      if (group && !Object.hasOwn(patch[group] ?? {}, key)) record(group, key, before, true);
  }
  return { inspect, warnings: () => [...groups.values()] };
}
