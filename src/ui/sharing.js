import { setProperty, setText } from './dom.js';
import { encodeDocument } from './persistence.js';

const SHARE_HINT = 'Copy this configuration link';

/** Owns pending asynchronous sharing and its feedback, not the authored document. */
export class Sharing {
  constructor(app) {
    this.app = app;
    this.request = null;
  }
  invalidate() {
    this.request = null;
  }
  clear() {
    const app = this.app;
    const { shareLink, statusLine, captureShareStatus } = app.el;
    this.invalidate();
    setProperty(shareLink, 'hidden', true);
    setProperty(shareLink, 'value', '');
    if (shareLink.parentNode !== statusLine.parentNode) statusLine.after(shareLink);
    setText(captureShareStatus, '');
    if (statusLine.textContent === SHARE_HINT) app.status('');
  }
  async share() {
    const app = this.app;
    if (app.capture.exporting || app.navigating) return;
    app.finishEdit();
    const url = new URL(location.href);
    url.hash = encodeDocument(app.document);
    this.clear();
    app.replaceHash(url);
    const session = app.capture.session;
    if (session) app.capture.clearRenderJobFeedback();
    const requester = app.doc.activeElement;
    const request = (this.request = Symbol());
    // A pending share must not steal focus from an edit, a new dialog or an active export.
    const current = () =>
      !app.destroyed &&
      this.request === request &&
      location.href === url.href &&
      app.capture.session === session &&
      !app.capture.exporting &&
      app.panels.state !== 'hidden' &&
      !app.el.shortcuts.open;
    const feedback = (message, transient = true) => {
      // Capture has its own visible status; the editor is inert behind the modal.
      if (session) setText(app.el.captureShareStatus, message);
      else app.status(message, { transient });
    };
    if (navigator.share) {
      try {
        await navigator.share({ title: 'Orbital Canvas', url: url.href });
        if (current()) feedback('Configuration shared');
        return;
      } catch (error) {
        if (!current()) return;
        if (error.name === 'AbortError') {
          feedback('Sharing cancelled');
          return;
        }
      }
    }
    try {
      await navigator.clipboard.writeText(url.href);
      if (current()) feedback('Configuration link copied');
    } catch {
      if (!current()) return;
      const field = app.el.shareLink;
      (session ? app.el.captureShareStatus : app.el.statusLine).after(field);
      field.value = url.href;
      field.hidden = false;
      feedback(SHARE_HINT, false);
      if (app.doc.activeElement === requester) {
        field.focus();
        field.select();
      }
    }
  }
}
