/**
 * A touch starts as a possible tap. A drag, a second finger anywhere on the
 * page or the browser taking over for a gesture cancels it. Watch in capture
 * so a second contact on a control outside the canvas also counts.
 */
function waitForTap(down, activate) {
  const doc = down.currentTarget.ownerDocument;
  const gesture = new AbortController();
  const options = { capture: true, signal: gesture.signal };
  const moved = event =>
    Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) > 10;
  function finish(event) {
    gesture.abort();
    if (event.type === 'pointerup' && event.pointerId === down.pointerId && !moved(event)) {
      activate();
    }
  }
  for (const type of ['pointerdown', 'pointercancel', 'pointerup', 'contextmenu']) {
    doc.addEventListener(type, finish, options);
  }
  doc.defaultView.addEventListener('blur', finish, { signal: gesture.signal });
  doc.addEventListener(
    'pointermove',
    event => {
      if (event.pointerId === down.pointerId && moved(event)) gesture.abort();
    },
    options
  );
}

/** Primary mouse/pen presses act immediately. Touch waits for a completed tap. */
export function createCanvasPointerDown({ renderer, keyboard, controller, store }) {
  return function handleCanvasPointerDown(e) {
    // Each finger reports button 0, including secondary touches.
    if (!renderer || e.button !== 0 || e.isPrimary === false) return;

    const areaId = renderer.hitTest(e.clientX, e.clientY);
    // Keep an existing board cursor on the clicked territory. Water and
    // mouse-only play keep the browser's default focus handling.
    if (areaId > 0 && keyboard.focusFromPointer(areaId)) e.preventDefault();

    // Water reaches the controller too, to dismiss the selection. Keep
    // Settings' outside-press handling synchronous so the controller sees
    // the open dropdown and refuses to spend the preview behind it.
    if (e.pointerType !== 'touch' || store.getState().settingsOpen) {
      controller.handleTerritoryClick(areaId);
      return;
    }
    // The store replaces its snapshot on every update. A tap begun on
    // another turn or preview cannot carry over to the new one.
    const pressed = store.getState();
    waitForTap(e, () => {
      if (store.getState() === pressed) controller.handleTerritoryClick(areaId);
    });
  };
}
