import { applyFields, fieldChanges } from './document.js';

/** History records only authored fields. Automatic camera motion updates the same live pose
 * but never enters a transaction. The artwork and editor share the document by reference. */
export class Editor {
  constructor(document) {
    this.document = document;
    this.past = [];
    this.future = [];
    this.pending = null;
  }
  load(document) {
    applyFields(this.document, fieldChanges(this.document, document), 'after');
    this.past.length = this.future.length = 0;
    this.pending = null;
  }
  begin(label) {
    this.pending ??= { label, changes: new Map() };
  }
  edit(patch) {
    const changes = fieldChanges(this.document, patch);
    if (!changes.length) return changes;
    if (!this.pending) throw new Error('Begin an edit before changing the document.');
    for (const change of changes) {
      const id = `${change.group}.${change.key}`;
      const first = this.pending.changes.get(id);
      this.pending.changes.set(id, { ...change, before: first ? first.before : change.before });
    }
    applyFields(this.document, changes, 'after');
    return changes;
  }
  #takePending() {
    const entry = this.pending;
    this.pending = null;
    if (!entry) return null;
    const changes = [...entry.changes.values()].filter(({ before, after }) => before !== after);
    return changes.length ? { label: entry.label, changes } : null;
  }
  commit() {
    const entry = this.#takePending();
    if (!entry) return null;
    this.past.push(entry);
    if (this.past.length > 50) this.past.shift();
    this.future.length = 0;
    return entry;
  }
  cancel() {
    const entry = this.#takePending();
    if (entry) applyFields(this.document, entry.changes, 'before');
    return entry;
  }
  undo(redo = false) {
    const from = redo ? this.future : this.past;
    const to = redo ? this.past : this.future;
    const entry = from.pop();
    if (!entry) return null;
    applyFields(this.document, entry.changes, redo ? 'after' : 'before');
    to.push(entry);
    return entry;
  }
}
