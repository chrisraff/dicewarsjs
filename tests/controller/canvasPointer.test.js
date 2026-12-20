// @vitest-environment jsdom
/**
 * Canvas pointer handler tests
 *
 * The listener main.jsx puts on the PixiJS canvas. Three decisions live in it
 * and none of them had coverage before (#211 follow-up 22): only the primary
 * button acts on the board (follow-up 15), the keyboard cursor follows the
 * pointer only when `focusFromPointer` says it moved, and a click on water
 * still reaches the controller so a half-made attack can be cancelled.
 */

import { createCanvasPointerDown } from '../../src/controller/canvasPointer.js';

/**
 * jsdom 24 does not implement `PointerEvent`, so the events are `MouseEvent`s
 * of type `pointerdown` — carrying everything the handler actually reads
 * (`button`, `isPrimary`, `clientX/Y`, `preventDefault`), and `defaultPrevented` reflects the
 * handler's own call on an undispatched event just as it would on a live one.
 *
 * The handler is called directly rather than dispatched at a real canvas
 * because jsdom swallows anything a listener throws: dispatching would let a
 * handler that lost its `renderer` guard blow up on `null.hitTest` and still
 * satisfy every "nothing was called" assertion below.
 */
function press(handler, { button = 0, isPrimary = true, clientX = 10, clientY = 20 } = {}) {
  const event = new MouseEvent('pointerdown', { button, clientX, clientY, cancelable: true });
  Object.defineProperty(event, 'isPrimary', { value: isPrimary });
  handler(event);
  return event;
}

function makeDeps({ areaId = 5, focusMoved = false } = {}) {
  return {
    renderer: { hitTest: vi.fn(() => areaId) },
    keyboard: { focusFromPointer: vi.fn(() => focusMoved) },
    controller: { handleTerritoryClick: vi.fn() },
  };
}

describe('createCanvasPointerDown', () => {
  it('asks the focus layer to follow the pointer and suppresses the default when it did', () => {
    const deps = makeDeps({ areaId: 5, focusMoved: true });

    const event = press(createCanvasPointerDown(deps), { clientX: 42, clientY: 99 });

    expect(deps.renderer.hitTest).toHaveBeenCalledWith(42, 99);
    expect(deps.keyboard.focusFromPointer).toHaveBeenCalledWith(5);
    // The preventDefault is what stops the compatibility mousedown's focus
    // fixup from blurring the button focusFromPointer just focused.
    expect(event.defaultPrevented).toBe(true);
    expect(deps.controller.handleTerritoryClick).toHaveBeenCalledWith(5);
  });

  it('leaves the default alone when the cursor did not move, and still plays the click', () => {
    const deps = makeDeps({ areaId: 5, focusMoved: false });

    const event = press(createCanvasPointerDown(deps));

    expect(deps.keyboard.focusFromPointer).toHaveBeenCalledWith(5);
    // A mouse-only player has no ring to keep: nothing was focused, so there is
    // no browser default worth suppressing.
    expect(event.defaultPrevented).toBe(false);
    expect(deps.controller.handleTerritoryClick).toHaveBeenCalledWith(5);
  });

  it.each([
    ['secondary', 2],
    ['middle', 1],
  ])('ignores a %s-button press on a territory entirely', (_label, button) => {
    const deps = makeDeps({ areaId: 5, focusMoved: true });

    const event = press(createCanvasPointerDown(deps), { button });

    // Not even hit-tested: a right-click is not the player pointing at the
    // board, so it plays no move and moves no cursor — and because nothing here
    // touches the event, the context menu it is really asking for still opens.
    expect(deps.renderer.hitTest).not.toHaveBeenCalled();
    expect(deps.keyboard.focusFromPointer).not.toHaveBeenCalled();
    expect(deps.controller.handleTerritoryClick).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  it('ignores a second finger during a tap but accepts the next separate tap', () => {
    const deps = makeDeps();
    const handler = createCanvasPointerDown(deps);
    press(handler);
    press(handler, { isPrimary: false });
    expect(deps.controller.handleTerritoryClick).toHaveBeenCalledExactlyOnceWith(5);
    expect(deps.keyboard.focusFromPointer).toHaveBeenCalledOnce();
    press(handler);
    expect(deps.controller.handleTerritoryClick).toHaveBeenCalledTimes(2);
  });

  it('forwards a click on water without offering it to the focus layer', () => {
    const deps = makeDeps({ areaId: 0, focusMoved: true });

    const event = press(createCanvasPointerDown(deps));

    // The ring is meant to drop on a water click, so the default stands and the
    // focus layer is never consulted...
    expect(deps.keyboard.focusFromPointer).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
    // ...while the controller still hears about it, which is how a half-made
    // attack gets cancelled by clicking off the board.
    expect(deps.controller.handleTerritoryClick).toHaveBeenCalledWith(0);
  });

  it('does nothing at all without a renderer', () => {
    const deps = makeDeps();
    const handler = createCanvasPointerDown({ ...deps, renderer: null });

    const event = press(handler);

    expect(deps.keyboard.focusFromPointer).not.toHaveBeenCalled();
    expect(deps.controller.handleTerritoryClick).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });
});

describe('touching the board', () => {
  function setup(state = {}) {
    const deps = makeDeps();
    const store = { getState: vi.fn(() => state) };
    const canvas = document.createElement('canvas');
    document.body.appendChild(canvas);
    canvas.addEventListener('pointerdown', createCanvasPointerDown({ ...deps, store }));
    function touch(type, { id = 1, target = canvas, x = 42, y = 50 } = {}) {
      const event = new MouseEvent(type, { clientX: x, clientY: y, bubbles: true });
      Object.assign(event, { pointerType: 'touch', pointerId: id, isPrimary: id === 1 });
      target.dispatchEvent(event);
    }
    return { store, touch, activate: deps.controller.handleTerritoryClick };
  }

  afterEach(() => document.body.replaceChildren());

  it('waits for release and accepts two deliberate taps at any speed', () => {
    const { touch, activate } = setup();
    touch('pointerdown');
    expect(activate).not.toHaveBeenCalled();
    touch('pointermove', { x: 44 });
    touch('pointerup', { x: 45 });
    expect(activate).toHaveBeenCalledExactlyOnceWith(5);
    touch('pointerdown');
    touch('pointerup');
    expect(activate).toHaveBeenCalledTimes(2);
  });

  it.each(['pointercancel', 'contextmenu', 'blur'])('drops the tap on %s', type => {
    const { touch, activate } = setup();
    touch('pointerdown');
    touch(type, { target: type === 'blur' ? window : document.body });
    touch('pointerup');
    expect(activate).not.toHaveBeenCalled();
    touch('pointerdown');
    touch('pointerup');
    expect(activate).toHaveBeenCalledExactlyOnceWith(5);
  });

  it('ignores a swipe even if the finger comes back to the same place', () => {
    const { touch, activate } = setup();
    touch('pointerdown');
    touch('pointermove', { y: 85 });
    touch('pointerup');
    touch('pointerdown');
    touch('pointerup', { x: 80 });
    expect(activate).not.toHaveBeenCalled();
  });

  it('cancels a pinch even if the second finger lands outside the canvas', () => {
    const { touch, activate } = setup();
    touch('pointerdown');
    touch('pointerdown', { id: 2, target: document.body });
    touch('pointerup', { id: 2, target: document.body });
    touch('pointerup');
    expect(activate).not.toHaveBeenCalled();
    touch('pointerdown');
    touch('pointerup');
    expect(activate).toHaveBeenCalledExactlyOnceWith(5);
  });

  it('never spends a new preview or turn on a release from the previous one', () => {
    const { store, touch, activate } = setup();
    touch('pointerdown');
    store.getState.mockReturnValue({ attackPreview: { to: 5 } });
    touch('pointerup');
    expect(activate).not.toHaveBeenCalled();
  });

  it('handles an outside press while the controller can still see Settings is open', () => {
    const { store, touch, activate } = setup({ settingsOpen: true });
    document.addEventListener(
      'pointerdown',
      () => store.getState.mockReturnValue({ settingsOpen: false }),
      { once: true }
    );
    const open = [];
    activate.mockImplementation(() => open.push(store.getState().settingsOpen));
    touch('pointerdown');
    touch('pointerup');
    expect(open).toEqual([true]);
  });
});
