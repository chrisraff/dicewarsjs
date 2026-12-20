/**
 * Canvas Pointer Handler
 *
 * Hit-test once on press. Keep mouse and pen input immediate and allow
 * touch gestures to cancel before the controller sees a tap. Settings
 * handles outside presses later in the document bubble phase.
 *
 * @module controller/canvasPointer
 */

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

/**
 * Build the canvas `pointerdown` listener.
 *
 * @param {Object} deps
 * @param {Object|null} deps.renderer - GameRenderer, or null when there is none (see below)
 * @param {Object} deps.keyboard - KeyboardController (for `focusFromPointer`)
 * @param {Object} deps.controller - GameController (for `handleTerritoryClick`)
 * @param {Object} deps.store - GameStore, used to discard taps begun on an earlier selection or turn
 * @returns {(e: PointerEvent) => void} The listener
 */
export function createCanvasPointerDown({ renderer, keyboard, controller, store }) {
  return function handleCanvasPointerDown(e) {
    /*
     * No renderer means no board to hit-test against. main.jsx wires this
     * listener whenever the canvas exists, passing null if construction or
     * initialization failed.
     */
    if (!renderer) return;

    /*
     * The primary button only (`button === 0`, which is also what touch and pen
     * report on first contact). The board is a thing you point at, and a right-
     * or middle-click is not pointing: it used to select a source or land an
     * attack, so the context menu opened over a half-made attack (#211 follow-up
     * 15). Nothing here cancels `contextmenu` — that is a different event and
     * the menu is the player's to have — a secondary press simply does nothing
     * to the board.
     */
    // Every finger reports button 0. A second finger in the same gesture
    // must not confirm the preview opened by the first one.
    if (e.button !== 0 || e.isPrimary === false) return;

    const areaId = renderer.hitTest(e.clientX, e.clientY);

    /*
     * Carry the keyboard's position to the clicked territory (#211). Taken only
     * when the board already held DOM focus — `focusFromPointer` says so by
     * returning true — so a mouse-only player never acquires a focus ring by
     * clicking. preventDefault() on the pointerdown suppresses the compatibility
     * mousedown, and with it the browser's focus fixup, which would otherwise
     * have blurred the button we just focused to `<body>`; the `click` still
     * fires and nothing on the canvas listens for it.
     *
     * A click on WATER (`areaId === 0`) is deliberately not offered to
     * `focusFromPointer` at all, so the default stands even with a territory
     * focused: focus drops to `<body>`, KeyboardController's `focusout` takes the
     * ring down, and a click on nothing is as good a way as any to say "done with
     * the keyboard position".
     */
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
