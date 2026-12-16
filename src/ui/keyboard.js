const editableText = (target) =>
  target?.closest(
    'textarea, [contenteditable]:not([contenteditable="false"]), input:not([type="range"]):not([type="checkbox"]):not([type="color"])'
  );

export function handleKeydown(app, event) {
  if (event.defaultPrevented || event.isComposing) return;
  const e = app.el;
  const modal = e.captureDialog.open ? e.captureDialog : e.shortcuts.open ? e.shortcuts : null;
  if (modal && event.key === 'Tab' && !event.ctrlKey && !event.altKey && !event.metaKey) {
    const fields = [
      ...modal.querySelectorAll('button,input,select,textarea,a[href],[tabindex]'),
    ].filter(
      (field) => !field.matches(':disabled') && field.tabIndex >= 0 && field.getClientRects().length
    );
    const edge = event.shiftKey ? fields[0] : fields.at(-1);
    if (edge && app.doc.activeElement === edge) {
      event.preventDefault();
      (event.shiftKey ? fields.at(-1) : fields[0]).focus();
    }
    return;
  }
  if (event.key === 'Escape') {
    if (app.capture.exporting) {
      event.preventDefault();
      app.capture.cancel();
      return;
    }
    if (modal) return;
    if (app.panels.state === 'closed' && !e.moreMenu.open) return;
    event.preventDefault();
    if (app.panels.state === 'hidden') app.panels.toggleUi(false);
    else if (e.moreMenu.open) {
      e.moreMenu.open = false;
      e.moreMenu.querySelector('summary').focus();
    } else if (app.panels.state !== 'closed') app.panels.close();
    return;
  }
  if (modal) return;
  const text = editableText(event.target);
  const key = event.key.toLowerCase();
  const historyKey = (event.ctrlKey || event.metaKey) && !event.altKey && key === 'z';
  const redoKey =
    event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && key === 'y';
  if (historyKey || redoKey) {
    if (text) return;
    event.preventDefault();
    app.undo(redoKey || event.shiftKey);
    return;
  }
  if (
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    text ||
    app.cameraInteraction.keydown(event)
  )
    return;
  if (event.target.closest('input,select,textarea,[contenteditable]')) return;
  if (
    event.key === ' ' &&
    !event.repeat &&
    event.target !== e.panelBody &&
    !event.target.closest('button,a,summary')
  ) {
    event.preventDefault();
    app.running ? app.stop() : app.start();
    return;
  }
  if (!app.preferences.shortcuts || event.repeat || (key === '0' && app.document.view === '2d'))
    return;
  const action = app.shortcuts[key];
  if (action) {
    event.preventDefault();
    action();
  }
}
