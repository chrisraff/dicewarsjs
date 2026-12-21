// @vitest-environment jsdom
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { App } from '../../src/ui/App.jsx';
import { createGameStore } from '../../src/store/GameStore.js';
import { createPreferencesManager } from '../../src/store/PreferencesManager.js';
import { createKeyboardController } from '../../src/controller/KeyboardController.js';
import { click, makeGameState, press, uiHost } from './fixtures.js';

const host = uiHost();
host.id = 'app';
const find = selector => host.querySelector(selector);
const button = label =>
  [...host.querySelectorAll('button')].find(b => b.textContent.trim() === label);
const labelled = label => find(`button[aria-label="${label}"]`);
const area = id => find(`#dw-area-${id}`);
const settings = () => labelled('Settings');
const dialog = () => find('[role="dialog"]');
const selectFrom = {
  awaitingInput: 'selectFrom',
  selectedFrom: null,
  selectedTo: null,
  attackPreview: null,
};
const selectTo = { awaitingInput: 'selectTo', selectedFrom: 1 };
const preview = {
  ...selectTo,
  selectedTo: 2,
  attackPreview: {
    from: 1,
    to: 2,
    attacker: 0,
    defender: 1,
    attackerDice: 3,
    defenderDice: 2,
    probability: 0.78,
    currentReinforcements: 2,
    projectedReinforcements: 3,
    links: [],
    newLinks: [],
  },
};

let keyboard;
let preferences;

function mount(overrides = {}) {
  const store = createGameStore({
    screen: 'playing',
    gameState: makeGameState(),
    playerNames: ['You', 'Blitz'],
    ...selectFrom,
    ...overrides,
  });
  const update = patch => vi.fn(() => store.setState(patch));
  const controller = {
    openRules: update({ rulesOpen: true }),
    closeRules: update({ rulesOpen: false }),
    openQuitConfirm: update({ quitConfirmOpen: true }),
    closeQuitConfirm: update({ quitConfirmOpen: false }),
    goToTitle: vi.fn(),
    cancelSelection: vi.fn(() => {
      if (store.getState().awaitingInput !== 'selectTo') return false;
      store.setState(selectFrom);
      return true;
    }),
    endHumanTurn: vi.fn(),
    confirmAttack: vi.fn(),
    toggleLargestGroup: vi.fn(),
    handleTerritoryClick: vi.fn(),
  };
  const hexGrid = { setFocusHighlight: vi.fn(), clearFocusHighlight: vi.fn() };
  preferences = createPreferencesManager();
  act(() => render(h(App, { store, controller, preferencesManager: preferences }), host));
  keyboard = createKeyboardController(store, controller, { hexGrid });
  return { store, controller, hexGrid };
}

afterEach(() => {
  keyboard?.destroy();
  preferences?.destroy();
  localStorage.clear();
});

// jsdom leaves Tab to us. Check the browser's document order and confirm that
// keydown isn't claimed by the board. Closed native dialogs are outside the walk.
function tabStops() {
  return [...host.querySelectorAll('a[href], button, [tabindex]')]
    .filter(el => el.tabIndex >= 0 && !el.disabled && !el.closest('dialog:not([open])'))
    .map(el => el.id || el.getAttribute('aria-label') || el.textContent.trim());
}

it('skips board work on focus and hint updates but refreshes legal targets on selection', () => {
  const game = makeGameState();
  const readAreas = vi.fn(() => game.areas);
  const { store } = mount({
    gameState: {
      ...game,
      get areas() {
        return readAreas();
      },
    },
  });
  readAreas.mockClear();
  act(() => store.setState({ focusedAreaId: 1, candidateAreas: [1] }));
  expect(readAreas).not.toHaveBeenCalled();
  act(() => store.setState(selectTo));
  expect(area(2).textContent).toContain('valid target');
  expect(readAreas).toHaveBeenCalled();
});

it('leaves focus alone and puts the board after Settings, quit and rules', () => {
  mount();
  expect(document.activeElement).toBe(document.body);
  expect(tabStops()).toEqual([
    'Settings',
    'Dice Wars, return home',
    'Rules: how to play',
    'dw-area-1',
    'dw-area-3',
    'End turn',
    'Largest group 2 connected territories, you earn 2 dice at turn end',
    'Turn order, Land, Stock: all player stats',
  ]);
  area(3).focus();
  expect(press('Tab').defaultPrevented).toBe(false);

  click(settings());
  expect(find('a[href]')).toBeTruthy();
  const stops = tabStops();
  expect(stops[stops.indexOf('dw-area-1') - 1]).toBe('Rules: how to play');
  act(() => find('.dw-set-panel button').focus());
  expect(settings().getAttribute('aria-expanded')).toBe('true');
  act(() => area(1).focus());
  expect(settings().getAttribute('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(area(1));
});

it('offers no board tab stop or End turn on an AI turn', () => {
  mount({ gameState: makeGameState({ currentPlayerIndex: 1 }) });
  expect(tabStops()).toEqual([
    'Settings',
    'Dice Wars, return home',
    'Rules: how to play',
    'Turn order, Land, Stock: all player stats',
  ]);
  expect(button('End turn')).toBeUndefined();
  expect(area(1)).toBeTruthy();
});

it('takes Tab straight from a previewed target to Roll dice and returns focus there', () => {
  const { controller } = mount(preview);
  const stops = tabStops();
  const index = stops.indexOf('dw-area-2');
  expect(stops.slice(index, index + 4)).toEqual(['dw-area-2', 'Roll dice', 'End turn', 'Clear']);
  button('Roll dice').focus();
  click(button('Roll dice'));
  expect(controller.confirmAttack).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(area(2));
});

it.each(['Roll dice', 'Clear'])('restores source focus on Escape from %s', label => {
  const { store, controller } = mount(preview);
  button(label).focus();
  expect(press('Escape').defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(area(1));
  expect(store.getState().focusedAreaId).toBe(1);
  expect(controller.openQuitConfirm).not.toHaveBeenCalled();
});

it('lets the native button handle Enter and allows E from the board and End turn', () => {
  const { controller } = mount();
  for (const target of [area(1), button('End turn')]) {
    target.focus();
    expect(press('Enter').defaultPrevented).toBe(false);
    click(target); // jsdom doesn't synthesize a click on Enter.
    expect(press('e').defaultPrevented).toBe(true);
  }
  expect(controller.handleTerritoryClick).toHaveBeenCalledExactlyOnceWith(1);
  expect(controller.endHumanTurn).toHaveBeenCalledTimes(3);
});

it('mirrors territory focus in the renderer and clears it on control focus', () => {
  const { store, hexGrid } = mount();
  area(3).focus();
  expect(store.getState().focusedAreaId).toBe(3);
  expect(hexGrid.setFocusHighlight).toHaveBeenCalledWith(3);
  labelled('Rules: how to play').focus();
  expect(store.getState().focusedAreaId).toBeNull();
  expect(hexGrid.clearFocusHighlight).toHaveBeenCalledOnce();
});

it.each(['rulesOpen', 'quitConfirmOpen'])('restores board focus and the ring after %s', key => {
  const { store } = mount();
  area(1).focus();
  expect(store.getState().focusedAreaId).toBe(1);
  act(() => store.setState({ [key]: true }));
  expect(dialog().contains(document.activeElement)).toBe(true);
  expect(store.getState().focusedAreaId).toBeNull();
  act(() => store.setState({ [key]: false }));
  expect(document.activeElement).toBe(area(1));
  expect(store.getState().focusedAreaId).toBe(1);
});

it('dismisses Settings, cancels selection, then opens Quit on separate Escape presses', () => {
  const { store, controller } = mount(selectTo);
  click(settings());
  expect(press('e').defaultPrevented).toBe(false);
  expect(controller.endHumanTurn).not.toHaveBeenCalled();
  expect(store.getState().settingsOpen).toBe(true);
  expect(press('Escape').defaultPrevented).toBe(true);
  expect(store.getState()).toMatchObject({ settingsOpen: false, ...selectTo });
  expect(controller.cancelSelection).not.toHaveBeenCalled();
  expect(press('Escape').defaultPrevented).toBe(true);
  expect(store.getState()).toMatchObject(selectFrom);
  expect(controller.openQuitConfirm).not.toHaveBeenCalled();
  press('Escape');
  expect(controller.openQuitConfirm).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(button('Keep playing'));
  press('Escape');
  expect(controller.closeQuitConfirm).toHaveBeenCalledOnce();
  expect(dialog()).toBeNull();
});

it.each([false, true])(
  'Rules claims Escape in capture with quitConfirmOpen=%s',
  quitConfirmOpen => {
    const { store, controller } = mount({ ...selectTo, rulesOpen: true, quitConfirmOpen });
    // A document listener that blocks window bubble must not deflect Rules.
    if (quitConfirmOpen)
      document.addEventListener('keydown', e => e.stopPropagation(), { once: true });
    expect(press('Escape').defaultPrevented).toBe(true);
    expect(store.getState()).toMatchObject({ ...selectTo, rulesOpen: false, quitConfirmOpen });
    expect(controller.closeRules).toHaveBeenCalledOnce();
    expect(controller.cancelSelection).not.toHaveBeenCalled();
    expect(controller.openQuitConfirm).not.toHaveBeenCalled();
    expect(controller.closeQuitConfirm).not.toHaveBeenCalled();
  }
);

it.each([
  ['title', 'How to play'],
  ['gameOver', 'How to play: the rules in one card'],
])('opens Rules on %s', (screen, label) => {
  const { controller } = mount({ screen, gameState: makeGameState({ winner: 1 }) });
  click(labelled(label));
  expect(controller.openRules).toHaveBeenCalledOnce();
  expect(dialog()).toBeTruthy();
  expect(controller.goToTitle).not.toHaveBeenCalled();
});

it('keeps Rules open over game over, then claims focus on Home after the opener is gone', () => {
  const { store, controller } = mount();
  const opener = labelled('Rules: how to play');
  opener.focus();
  click(opener);
  expect(controller.openQuitConfirm).not.toHaveBeenCalled();
  const card = dialog();
  act(() => store.setState({ screen: 'gameOver', gameState: makeGameState({ winner: 1 }) }));
  expect(opener.isConnected).toBe(false);
  expect(dialog()).toBe(card);
  expect(card.contains(document.activeElement)).toBe(true);
  click(labelled('Close how to play'));
  expect(controller.closeRules).toHaveBeenCalledOnce();
  expect(dialog()).toBeNull();
  expect(settings()).toBeTruthy();
  expect(document.activeElement).toBe(button('Home'));
});

it('keeps a single live region across the game and releases board focus at game over', () => {
  const { store } = mount({ screen: 'title', gameState: null, awaitingInput: null });
  const region = find('[role="status"]');
  expect(region.textContent).toBe('');
  act(() => store.setState({ screen: 'playing', gameState: makeGameState(), ...selectFrom }));
  expect(find('[role="status"]')).toBe(region);
  expect(region.textContent).toContain('Your turn');
  area(1).focus();
  expect(store.getState().focusedAreaId).toBe(1);
  act(() =>
    store.setState({
      screen: 'gameOver',
      gameState: makeGameState({ winner: 0 }),
      focusedAreaId: null,
      awaitingInput: null,
    })
  );
  expect(area(1)).toBeNull();
  expect(store.getState().focusedAreaId).toBeNull();
  expect(document.activeElement).toBe(button('Home'));
  expect([...host.querySelectorAll('[role="status"]')]).toEqual([region]);
  expect(find('[role="status"]')).toBe(region);
  expect(region.textContent).toBe('Game over. You win!');
});
