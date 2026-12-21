// @vitest-environment jsdom
import { createCanvasPointerDown } from '../../src/controller/canvasPointer.js';

function makeDeps({ areaId = 5, focusMoved = false } = {}) {
  return {
    renderer: { hitTest: vi.fn(() => areaId) },
    keyboard: { focusFromPointer: vi.fn(() => focusMoved) },
    controller: { handleTerritoryClick: vi.fn() },
  };
}

// Call the mouse handler directly so jsdom cannot swallow a listener exception.
function press(deps, { button = 0, isPrimary = true } = {}) {
  const event = new MouseEvent('pointerdown', {
    button,
    clientX: 42,
    clientY: 99,
    cancelable: true,
  });
  Object.assign(event, { isPrimary });
  createCanvasPointerDown(deps)(event);
  return event;
}

it.each([true, false])('preserves keyboard focus only when it moved (%s)', focusMoved => {
  const deps = makeDeps({ focusMoved });
  const event = press(deps);
  expect(deps.renderer.hitTest).toHaveBeenCalledExactlyOnceWith(42, 99);
  expect(deps.keyboard.focusFromPointer).toHaveBeenCalledWith(5);
  expect(event.defaultPrevented).toBe(focusMoved);
  expect(deps.controller.handleTerritoryClick).toHaveBeenCalledWith(5);
});

it('forwards water to cancel a selection without moving the keyboard cursor', () => {
  const deps = makeDeps({ areaId: 0, focusMoved: true });
  expect(press(deps).defaultPrevented).toBe(false);
  expect(deps.keyboard.focusFromPointer).not.toHaveBeenCalled();
  expect(deps.controller.handleTerritoryClick).toHaveBeenCalledWith(0);
});

it('ignores extra buttons, secondary pointers and missing renderers', () => {
  const deps = makeDeps({ focusMoved: true });
  for (const input of [{ button: 1 }, { button: 2 }, { isPrimary: false }]) {
    expect(press(deps, input).defaultPrevented).toBe(false);
  }
  expect(press({ ...deps, renderer: null }).defaultPrevented).toBe(false);
  expect(deps.renderer.hitTest).not.toHaveBeenCalled();
  expect(deps.keyboard.focusFromPointer).not.toHaveBeenCalled();
  expect(deps.controller.handleTerritoryClick).not.toHaveBeenCalled();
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
