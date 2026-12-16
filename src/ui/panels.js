import { setAttribute, setText } from './dom.js';

// With the UI hidden, Show controls recedes after this long without pointer or key input.
const IDLE_DELAY = 2500;

/** Owns inspector visibility, page selection, scroll and focus restoration. */
export class Panels {
  constructor(doc, el, viewport, { onHide, canToggle }) {
    this.doc = doc;
    this.el = el;
    this.viewport = viewport;
    this.onHide = onHide;
    this.canToggle = canToggle;
    this.state = 'closed';
    this.scroll = new Map();
    this.idleTimer = null;
  }
  set(state) {
    const e = this.el;
    if (this.state === 'explore' || this.state === 'edit')
      this.scroll.set(this.state, e.panelBody.scrollTop);
    this.state = state;
    const hidden = state === 'hidden',
      open = state === 'explore' || state === 'edit';
    this.doc.body.dataset.panel = state;
    if (hidden) {
      e.moreMenu.open = false;
      this.onHide();
    }
    // Messages stay mounted: CSS keeps only transient status visible over the bare artwork.
    e.topBar.hidden = e.bottomBar.hidden = hidden;
    e.panel.hidden = !open;
    e.explorePage.hidden = state !== 'explore';
    e.editPage.hidden = state !== 'edit';
    setText(e.inspectorTitle, state === 'explore' ? 'Presets' : 'Edit');
    setAttribute(e.panelToggle, 'aria-expanded', String(state === 'edit'));
    setAttribute(e.presetsButton, 'aria-expanded', String(state === 'explore'));
    e.showUiButton.hidden = !hidden;
    this.wake();
    this.viewport.measure();
    if (open) e.panelBody.scrollTop = this.scroll.get(state) ?? 0;
  }
  toggle(page) {
    if (this.state === page) this.close();
    else {
      this.set(page);
      this.el.panelBody.focus({ preventScroll: true });
    }
  }
  close() {
    const target = this.state === 'explore' ? this.el.presetsButton : this.el.panelToggle;
    this.set('closed');
    target.focus();
  }
  wake() {
    clearTimeout(this.idleTimer);
    this.idleTimer = null;
    const button = this.el.showUiButton;
    setAttribute(button, 'data-idle', null);
    if (this.state === 'hidden')
      this.idleTimer = setTimeout(() => setAttribute(button, 'data-idle', ''), IDLE_DELAY);
  }
  toggleUi(hidden = this.state !== 'hidden') {
    if (!this.canToggle()) return;
    this.set(hidden ? 'hidden' : 'closed');
    (hidden ? this.el.showUiButton : this.el.panelToggle).focus();
  }
  bind(on) {
    const e = this.el;
    on(e.panelClose, 'click', () => this.close());
    for (const type of ['pointermove', 'pointerdown', 'keydown'])
      on(this.doc, type, () => this.state === 'hidden' && this.wake(), { passive: true });
    on(e.expandButton, 'click', () => {
      const expanded = e.panel.classList.toggle('is-expanded');
      e.expandButton.textContent = expanded ? 'Collapse' : 'Expand';
      e.expandButton.setAttribute('aria-expanded', String(expanded));
      this.viewport.measure();
    });
  }
  destroy() {
    clearTimeout(this.idleTimer);
    this.idleTimer = null;
  }
}
