// @vitest-environment jsdom
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { createGameController } from '../../src/controller/GameController.js';
import { createKeyboardController } from '../../src/controller/KeyboardController.js';
import { BoardFocus } from '../../src/ui/BoardFocus.jsx';
import { createGameStore } from '../../src/store/GameStore.js';

function makeGameState(overrides = {}) {
  return {
    phase: 'playing',
    turnOrder: [0, 1],
    currentPlayerIndex: 0,
    history: [],
    areas: [
      { size: 0, owner: -1, dice: 0, neighborAreaIds: [] },
      { size: 1, owner: 0, dice: 3, neighborAreaIds: [2, 3] },
      { size: 1, owner: 1, dice: 2, neighborAreaIds: [1, 3] },
      { size: 1, owner: 0, dice: 1, neighborAreaIds: [1, 2] },
      { size: 1, owner: 0, dice: 2, neighborAreaIds: [] },
    ],
    players: [
      { id: 0, alive: true, territoryCount: 3 },
      { id: 1, alive: true, territoryCount: 1 },
    ],
    ...overrides,
  };
}

const areaButton = id => document.getElementById(`dw-area-${id}`);
let store, grid, controller, keyboard, board, controls;

function control(tag = 'button') {
  return controls.appendChild(document.createElement(tag));
}

function press(key, opts = {}) {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...opts });
  document.activeElement.dispatchEvent(event);
  return event.defaultPrevented;
}

function expectFocus(id) {
  expect(document.activeElement).toBe(areaButton(id));
  expect(store.getState().focusedAreaId).toBe(id);
  expect(grid.setFocusHighlight).toHaveBeenLastCalledWith(id);
}

beforeEach(() => {
  store = createGameStore();
  store.setState({
    screen: 'playing',
    humanPlayerIndex: 0,
    gameState: makeGameState(),
    playerNames: ['You', 'Blitz'],
    awaitingInput: 'selectFrom',
  });
  grid = {
    setFocusHighlight: vi.fn(),
    clearFocusHighlight: vi.fn(),
    centers: [null, { x: 50, y: 50 }, { x: 150, y: 50 }, { x: 50, y: 150 }, { x: 150, y: 150 }],
  };
  controller = {
    handleTerritoryClick: vi.fn(),
    endHumanTurn: vi.fn(),
    cancelSelection: vi.fn(() => false),
  };
  // Use the actual hidden buttons to check the id, focus and activation contract.
  controls = document.body.appendChild(document.createElement('div'));
  board = control('div');
  act(() => render(h(BoardFocus, { store, onSelect: controller.handleTerritoryClick }), board));
  keyboard = createKeyboardController(store, controller, { hexGrid: grid });
});

afterEach(() => {
  keyboard.destroy();
  act(() => render(null, board));
  controls.remove();
  vi.restoreAllMocks();
});

it.each([
  ['title', { screen: 'title' }],
  ['animation', { animationPhase: 'battle' }],
  ['spectating', { humanPlayerIndex: null }],
  ['AI turn', { gameState: makeGameState({ currentPlayerIndex: 1 }) }],
  ['no game', { gameState: null }],
  ['quit confirmation', { quitConfirmOpen: true }],
  ['rules', { rulesOpen: true }],
  ['settings', { settingsOpen: true }],
])('leaves the board keys alone during %s', (_, state) => {
  areaButton(1).focus();
  store.setState(state);
  for (const key of ['ArrowRight', 'e', 'Escape']) expect(press(key)).toBe(false);
  expectFocus(1);
  expect(controller.cancelSelection).not.toHaveBeenCalled();
  expect(controller.endHumanTurn).not.toHaveBeenCalled();
});

it('respects an Escape already handled by a dialog in the capture phase', () => {
  document.addEventListener('keydown', e => e.preventDefault(), { capture: true, once: true });
  press('Escape');
  expect(controller.cancelSelection).not.toHaveBeenCalled();
});

describe('arrow navigation', () => {
  it('enters at the first live human territory, skipping empty slots and opponents', () => {
    const gameState = makeGameState();
    gameState.areas[1].size = 0;
    act(() => store.setState({ gameState }));
    expect(areaButton(1)).toBeNull();
    const focus = vi.spyOn(areaButton(3), 'focus');
    expect(press('ArrowRight')).toBe(true);
    expectFocus(3);
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
  });

  it.each([
    [1, 'ArrowRight', 2],
    [1, 'ArrowDown', 3],
    [2, 'ArrowLeft', 1],
    [3, 'ArrowUp', 1],
    [4, 'ArrowRight', 4],
  ])('from %i, %s lands on %i without dropping the ring', (from, key, to) => {
    areaButton(from).focus();
    expect(press(key)).toBe(true);
    expectFocus(to);
    expect(grid.clearFocusHighlight).not.toHaveBeenCalled();
  });

  it('uses the displayed stacks and ignores a neighbor with no center', () => {
    grid.centers = [null, { x: 90, y: 50 }, { x: 90, y: 130 }, { x: 210, y: 50 }];
    areaButton(1).focus();
    press('ArrowRight');
    expectFocus(3);
    grid.centers[1] = null;
    press('ArrowLeft');
    expectFocus(2);
  });

  it('prefers a stack directly above over an upper-left diagonal', () => {
    grid.centers[2] = { x: 0, y: 0 };
    grid.centers[3] = { x: 50, y: 0 };
    areaButton(1).focus();
    press('ArrowUp');
    expectFocus(3);
  });

  it('stays put and warns only once when territory centers are unavailable', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    grid.centers = null;
    areaButton(1).focus();
    press('ArrowRight');
    press('ArrowDown');
    expectFocus(1);
    expect(warn).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('centers'));
  });

  it('warns once per cause when a board button refuses focus or is missing', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    areaButton(1).focus();
    // jsdom permits focus even on disabled controls with an explicit tabindex.
    areaButton(2).removeAttribute('tabindex');
    areaButton(2).disabled = true;
    press('ArrowRight');
    press('ArrowRight');
    areaButton(2).remove();
    for (let i = 0; i < 2; i++) {
      press('ArrowRight');
      expect(keyboard.focusFromPointer(2)).toBe(false);
    }
    expectFocus(1);
    areaButton(1).remove();
    press('ArrowRight');
    expect(warn.mock.calls.map(([message]) => message)).toEqual([
      expect.stringContaining('(arrow-step:refused)'),
      expect.stringContaining('territory 2 (arrow-step)'),
      expect.stringContaining('(pointer)'),
      expect.stringContaining('territory 1 (arrow-enter)'),
    ]);
  });
});
it('previews and switches targets via native activation, with Escape restoring the cursor', () => {
  const game = createGameController(store, null, null);
  controller.handleTerritoryClick.mockImplementation(game.handleTerritoryClick);
  controller.cancelSelection.mockImplementation(game.cancelSelection);
  const state = store.getState().gameState;
  const areas = state.areas.map(area => ({ ...area }));
  areas[3].owner = 1; // A second legal target, reachable from the first.
  act(() => store.setState({ gameState: { ...state, areas } }));

  // jsdom leaves native activation to the test.
  const activate = key => {
    expect(press(key)).toBe(false);
    act(() => document.activeElement.click());
  };
  areaButton(1).focus();
  activate('Enter');
  press('ArrowRight');
  expect(document.activeElement).toBe(areaButton(2));
  activate(' ');
  expect(store.getState().attackPreview).toMatchObject({ from: 1, to: 2 });
  // Switching to button-only confirmation also applies to the current preview.
  act(() => store.setState({ preferences: { rollOnReselect: 'off' } }));
  activate('Enter');
  expect(store.getState().attackPreview).toMatchObject({ from: 1, to: 2 });
  press('ArrowDown');
  expect(document.activeElement).toBe(areaButton(3));
  activate('Enter');
  expect(store.getState().attackPreview).toMatchObject({ from: 1, to: 3 });
  expect(store.getState().gameState.history).toEqual([]);
  expect(press('Tab')).toBe(false);
  expect(areaButton(3).tabIndex).toBe(0);
  expect(areaButton(4).tabIndex).toBe(-1);

  act(() => game.toggleLargestGroup());
  act(() => expect(press('Escape')).toBe(true));
  expect(store.getState().attackPreview).toMatchObject({ from: 1, to: 3 });
  act(() => expect(press('Escape')).toBe(true));
  expect(store.getState()).toMatchObject({
    selectedFrom: null,
    selectedTo: null,
    attackPreview: null,
    focusedAreaId: 3,
  });
  expect(document.activeElement).toBe(areaButton(3));
  expect(grid.clearFocusHighlight).not.toHaveBeenCalled();
  expect(press('Escape')).toBe(false);
});

it('lets the browser Tab or Shift+Tab into and out of the board', () => {
  for (const target of [document.body, areaButton(1), control()]) {
    target.focus();
    expect(press('Tab')).toBe(false);
    expect(press('Tab', { shiftKey: true })).toBe(false);
    expect(document.activeElement).toBe(target);
  }
});

it('returns from a dismissed Roll control to the previewed territory', () => {
  const roll = control();
  roll.dataset.returnArea = '2';
  roll.focus();
  expect(press('Escape')).toBe(false);
  expect(document.activeElement).toBe(roll);
  controller.cancelSelection.mockReturnValue(true);
  expect(press('Escape')).toBe(true);
  expectFocus(2);
});

it('ends the turn from the page, board or a control, with either case of E', () => {
  expect(press('e')).toBe(true);
  areaButton(1).focus();
  expect(press('E', { shiftKey: true })).toBe(true);
  control().focus();
  expect(press('e')).toBe(true);
  expect(controller.endHumanTurn).toHaveBeenCalledTimes(3);
});

it('preserves browser shortcuts and typing in text fields', () => {
  for (const modifier of ['ctrlKey', 'altKey', 'metaKey']) {
    expect(press('e', { [modifier]: true })).toBe(false);
  }
  for (const tag of ['input', 'select', 'textarea', 'div']) {
    const field = control(tag);
    if (tag === 'div') {
      field.tabIndex = 0;
      Object.defineProperty(field, 'isContentEditable', { value: true });
    }
    field.focus();
    expect(press('e')).toBe(false);
  }
  expect(controller.endHumanTurn).not.toHaveBeenCalled();
});

it('clears the ring on blur, then reenters on the first human territory', () => {
  areaButton(3).focus();
  areaButton(3).blur();
  expect(grid.clearFocusHighlight).toHaveBeenCalledOnce();
  expect(store.getState().focusedAreaId).toBeNull();
  press('ArrowDown');
  expectFocus(1);
  control().focus();
  expect(grid.clearFocusHighlight).toHaveBeenCalledTimes(2);
  expect(store.getState().focusedAreaId).toBeNull();
  areaButton(1).focus();
  expectFocus(1);
  expect(grid.setFocusHighlight).toHaveBeenCalledTimes(3);
});

it('carries an existing keyboard cursor with pointer clicks, including during AI animations', () => {
  expect(keyboard.focusFromPointer(3)).toBe(false);
  expect(store.getState().focusedAreaId).toBeNull();
  areaButton(1).focus();
  expect(keyboard.focusFromPointer(3)).toBe(true);
  expectFocus(3);
  store.setState({ animationPhase: 'battle', gameState: makeGameState({ currentPlayerIndex: 1 }) });
  expect(press('ArrowUp')).toBe(false);
  expect(keyboard.focusFromPointer(2)).toBe(true);
  expectFocus(2);
});

it('leaves other controls in focus without redundant store writes', () => {
  const notify = vi.fn();
  const unsubscribe = store.subscribe(notify);
  const quit = control();
  quit.id = 'dw-area-controls';
  quit.focus();
  expect(press('ArrowRight')).toBe(false);
  expect(keyboard.focusFromPointer(3)).toBe(false);
  expect(document.activeElement).toBe(quit);
  expect(notify).not.toHaveBeenCalled();
  unsubscribe();
});

it('ignores territory focus off the playing screen', () => {
  store.setState({ screen: 'title' });
  areaButton(1).focus();
  expect(store.getState().focusedAreaId).toBeNull();
  expect(grid.setFocusHighlight).not.toHaveBeenCalled();
});

it('removes both focus listeners and all shortcuts on destroy', () => {
  areaButton(1).focus();
  keyboard.destroy();
  areaButton(1).blur();
  areaButton(2).focus();
  expect(press('ArrowDown')).toBe(false);
  expect(grid.clearFocusHighlight).not.toHaveBeenCalled();
  expect(store.getState().focusedAreaId).toBe(1);
});
