// BoardFocus owns the native Tab order and activation. Arrows move DOM focus,
// then the same focus events mirror a Tab, an arrow or a click into the ring.
const AREA_ID_PREFIX = 'dw-area-';
const ARROW_ANGLES = {
  ArrowRight: 0,
  ArrowDown: Math.PI / 2,
  ArrowLeft: Math.PI,
  ArrowUp: -Math.PI / 2,
};

export function areaElementId(areaId) {
  return `${AREA_ID_PREFIX}${areaId}`;
}

function areaIdOf(el) {
  const id = el?.id;
  if (typeof id !== 'string' || !id.startsWith(AREA_ID_PREFIX)) return null;
  const rest = id.slice(AREA_ID_PREFIX.length);
  return /^[1-9][0-9]*$/.test(rest) ? Number(rest) : null;
}

function isTextEntry(el) {
  const tag = el?.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el?.isContentEditable;
}

/** Keyboard navigation and focus tracking for the playing screen. */
export function createKeyboardController(store, controller, renderer) {
  const warned = new Set();

  function warnOnce(cause, message) {
    if (warned.has(cause)) return;
    warned.add(cause);
    console.warn(`[KeyboardController] ${message}`);
  }

  function handleKeyDown(e) {
    // Rules can close in the capture phase of this same Escape press.
    if (e.defaultPrevented) return;
    const state = store.getState();
    const { gameState, humanPlayerIndex } = state;
    if (
      state.screen !== 'playing' ||
      state.quitConfirmOpen ||
      state.rulesOpen ||
      state.settingsOpen ||
      state.animationPhase !== 'idle' ||
      humanPlayerIndex == null ||
      !gameState ||
      gameState.turnOrder[gameState.currentPlayerIndex] !== humanPlayerIndex
    )
      return;

    const active = document.activeElement;
    if (Object.hasOwn(ARROW_ANGLES, e.key)) {
      const fromId = areaIdOf(active);
      // Enter from a fresh page or blur. Leave arrows to any other focused control.
      if (
        fromId == null &&
        active &&
        active !== document.body &&
        active !== document.documentElement
      )
        return;
      e.preventDefault();
      moveFocus(ARROW_ANGLES[e.key], gameState.areas, fromId, humanPlayerIndex);
    } else if (e.key === 'e' || e.key === 'E') {
      if (isTextEntry(active) || e.ctrlKey || e.metaKey || e.altKey) return;
      e.preventDefault();
      controller.endHumanTurn();
    } else if (e.key === 'Escape') {
      // Restore the territory before Roll/Clear unmounts. Unclaimed Escape
      // bubbles to the window-level quit handler.
      const returnArea = active?.dataset?.returnArea;
      if (controller.cancelSelection()) {
        e.preventDefault();
        if (returnArea) focusArea(Number(returnArea), 'cancel');
      }
    }
  }

  function handleFocusIn(e) {
    if (store.getState().screen !== 'playing') return;
    const id = areaIdOf(e.target);
    if (id == null) return clearBoardFocus();
    store.setState({ focusedAreaId: id });
    renderer?.hexGrid.setFocusHighlight(id);
  }

  function handleFocusOut(e) {
    // A blur may have no matching focusin. Between territories, the next
    // focusin moves the ring directly, avoiding a visible blink.
    if (areaIdOf(e.target) != null && areaIdOf(e.relatedTarget) == null) clearBoardFocus();
  }

  function clearBoardFocus() {
    if (store.getState().focusedAreaId == null) return;
    store.setState({ focusedAreaId: null });
    renderer?.hexGrid.clearFocusHighlight();
  }

  function moveFocus(targetAngle, areas, fromId, humanIdx) {
    if (fromId == null) {
      const first = areas.findIndex(
        (area, id) => id > 0 && area?.size > 0 && area.owner === humanIdx
      );
      if (first > 0) focusArea(first, 'arrow-enter');
      return;
    }

    // The renderer positions each stack on land and updates its base on resize.
    const neighbors = areas[fromId]?.neighborAreaIds;
    if (!neighbors?.length) return;
    const centers = renderer?.hexGrid?.centers;
    const origin = centers?.[fromId];
    if (!origin) {
      warnOnce('centers', 'Cannot navigate: territory centers not available');
      return;
    }
    let bestNeighbor = null;
    let bestScore = Infinity;
    for (const id of neighbors) {
      const neighbor = centers[id];
      if (!neighbor) continue;
      const angle = Math.atan2(neighbor.y - origin.y, neighbor.x - origin.x);
      const delta = Math.abs(angle - targetAngle);
      const distance = Math.min(delta, 2 * Math.PI - delta);
      if (distance < bestScore) {
        bestScore = distance;
        bestNeighbor = id;
      }
    }
    if (bestNeighbor !== null) focusArea(bestNeighbor, 'arrow-step');
  }

  function focusArea(areaId, cause) {
    const el = document.getElementById(areaElementId(areaId));
    // The buttons are visually clipped. Scrolling to them would jump the page.
    el?.focus({ preventScroll: true });
    if (el && document.activeElement === el) return true;
    const reason = el ? `${cause}:refused` : cause;
    warnOnce(
      reason,
      `no board button for territory ${areaId} (${reason}) — is BoardFocus mounted?`
    );
    return false;
  }

  // Carry a keyboard cursor along with the pointer, including during an AI
  // turn. A mouse-only player never acquires a ring by clicking.
  function focusFromPointer(areaId) {
    return areaIdOf(document.activeElement) != null && focusArea(areaId, 'pointer');
  }

  const listeners = new AbortController();
  const options = { signal: listeners.signal };
  document.addEventListener('keydown', handleKeyDown, options);
  document.addEventListener('focusin', handleFocusIn, options);
  document.addEventListener('focusout', handleFocusOut, options);

  return { focusFromPointer, destroy: () => listeners.abort() };
}
