// @vitest-environment jsdom
/**
 * App playing-screen quit wiring (#181).
 *
 * GameHUD.test.js proves the logo reports its clicks and
 * QuitConfirm.test.js proves each answer calls the prop it was handed; neither
 * sees which controller method App actually wired to which prop. Swapping
 * onCancel and onConfirm would leave both suites green and quit the game on
 * Keep playing, so assert the hookup itself against a stub controller.
 */
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { App } from '../../src/ui/App.jsx';
import { createGameStore } from '../../src/store/GameStore.js';

let container;

afterEach(() => {
  if (container) {
    render(null, container);
    container.remove();
    container = null;
  }
});

function makeGameState() {
  return {
    turnOrder: [0, 1],
    currentPlayerIndex: 0,
    /* The playing screen renders BoardFocus, which walks the board (#211), so
       a bare two-seat fixture needs territories to walk. */
    areas: {
      0: null,
      1: { owner: 0, dice: 3, neighborAreaIds: [2] },
      2: { owner: 1, dice: 2, neighborAreaIds: [1] },
    },
    players: [
      { id: 0, territoryCount: 5, stock: 1, eliminated: false },
      { id: 1, territoryCount: 4, stock: 0, eliminated: false },
    ],
  };
}

function renderPlaying(overrides = {}) {
  const store = createGameStore();
  store.setState({
    screen: 'playing',
    gameState: makeGameState(),
    humanPlayerIndex: 0,
    awaitingInput: 'selectFrom',
    ...overrides,
  });
  const controller = {
    openQuitConfirm: vi.fn(),
    closeQuitConfirm: vi.fn(),
    goToTitle: vi.fn(),
    endHumanTurn: vi.fn(),
  };

  container = document.createElement('div');
  document.body.appendChild(container);
  act(() => {
    render(h(App, { store, controller }), container);
  });
  return { store, controller };
}

const homeBtn = () => container.querySelector('button[aria-label="Dice Wars, return home"]');
const dialogBtn = text =>
  Array.from(container.querySelectorAll('[role="dialog"] button')).find(
    b => b.textContent.trim() === text
  );

describe('App playing-screen quit wiring', () => {
  it('the logo opens the confirmation and leaves the board intact', () => {
    const { controller } = renderPlaying();

    act(() => homeBtn().click());

    expect(controller.openQuitConfirm).toHaveBeenCalledTimes(1);
    expect(controller.goToTitle).not.toHaveBeenCalled();
  });

  it('returns focus to the logo and keeps the same board after cancelling', () => {
    const { store, controller } = renderPlaying();
    const board = store.getState().gameState;
    controller.openQuitConfirm.mockImplementation(() => store.setState({ quitConfirmOpen: true }));
    controller.closeQuitConfirm.mockImplementation(() =>
      store.setState({ quitConfirmOpen: false })
    );
    homeBtn().focus();
    act(() => homeBtn().querySelector('.tt-logo').click());
    expect(document.activeElement).toBe(dialogBtn('Keep playing'));
    act(() => dialogBtn('Keep playing').click());
    expect(document.activeElement).toBe(homeBtn());
    expect(store.getState().gameState).toBe(board);
    expect(controller.goToTitle).not.toHaveBeenCalled();
  });

  it('Quit in the dialog goes to the title', () => {
    const { controller } = renderPlaying({ quitConfirmOpen: true });

    act(() => dialogBtn('Quit').click());

    expect(controller.goToTitle).toHaveBeenCalledTimes(1);
    // goToTitle resets the flag itself; a closeQuitConfirm here would be a
    // second, redundant store write on the way out.
    expect(controller.closeQuitConfirm).not.toHaveBeenCalled();
  });

  it('Keep playing in the dialog only dismisses it', () => {
    const { controller } = renderPlaying({ quitConfirmOpen: true });

    act(() => dialogBtn('Keep playing').click());

    expect(controller.closeQuitConfirm).toHaveBeenCalledTimes(1);
    expect(controller.goToTitle).not.toHaveBeenCalled();
  });

  /*
   * #189: the one route to the title where two focus mechanisms meet.
   * QuitConfirm hands focus back to its opener as it unmounts, and TitleScreen
   * claims Preview map as it mounts; the logo is torn down with
   * the board, so Preview map is where the keyboard has to end up.
   */
  it('lands focus on Preview map after Quit in the dialog', () => {
    const { store, controller } = renderPlaying();
    controller.openQuitConfirm.mockImplementation(() => store.setState({ quitConfirmOpen: true }));
    controller.goToTitle.mockImplementation(() =>
      store.setState({ screen: 'title', gameState: null, quitConfirmOpen: false })
    );

    // Opened from the HUD control by keyboard, so the dialog has a real opener to restore to.
    homeBtn().focus();
    act(() => homeBtn().click());
    expect(dialogBtn('Quit')).toBeTruthy();

    act(() => dialogBtn('Quit').click());

    const start = [...container.querySelectorAll('button')].find(
      b => b.textContent === 'Preview map'
    );
    expect(start).toBeTruthy();
    expect(document.activeElement).toBe(start);
  });
});
