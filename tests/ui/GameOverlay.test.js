// @vitest-environment jsdom
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { createGameController } from '../../src/controller/GameController.js';
import { createGameStore } from '../../src/store/GameStore.js';
import { GameHUD } from '../../src/ui/GameHUD.jsx';
import { COLORBLIND_PLAYER_COLORS_CSS, PLAYER_COLORS_CSS } from '../../src/renderer/constants.js';
import { crossroads } from '../helpers/tabletop.js';
import { click, uiHost } from './fixtures.js';

const root = uiHost();
let store, controller, renderer, battle, endTurnForReal;
const find = selector => root.querySelector(selector);
const area = id => find(`#dw-area-${id}`);
const end = () => find('.dw-end-turn');
const roll = () => find('button[aria-describedby="dw-forecast"]');
const prompt = () => find('.tt-status').textContent;
function pick(target = 16) {
  click(area(1));
  click(area(target));
}
function set(patch) {
  act(() => store.setState(patch));
}

function holdReinforcements() {
  const first = Promise.withResolvers();
  renderer.animateReinforcements = vi
    .fn()
    .mockReturnValueOnce(first.promise)
    .mockReturnValue(new Promise(() => {}));
  return first.resolve;
}

beforeEach(() => {
  battle = Promise.withResolvers();
  const gameState = crossroads();
  store = createGameStore({
    gameState,
    screen: 'playing',
    playerNames: ['You', 'Conqueror', 'Blitz', 'Survivor'],
    awaitingInput: 'selectFrom',
    preferences: { boardHints: 'on', reducedMotion: 'on' },
  });
  renderer = {
    hexGrid: {
      setHighlight: vi.fn(),
      setCandidateHighlights: vi.fn(),
      clearCandidateHighlights: vi.fn(),
      clearSelectionHighlights: vi.fn(),
    },
    update: vi.fn(),
    battle: { play: vi.fn(() => battle.promise) },
  };
  controller = createGameController(store, renderer);
  endTurnForReal = controller.endHumanTurn;
  controller.endHumanTurn = vi.fn();
  act(() => render(h(GameHUD, { store, controller }), root));
});
afterEach(() => {
  vi.useRealTimers();
});

describe('below-board attack preview', () => {
  it('leaves the engine untouched as the player compares two targets', () => {
    const initial = store.getState().gameState;
    expect(prompt()).toContain('Choose your stack');
    expect(roll()).toBeNull();
    click(area(1));
    expect(prompt()).toContain('Choose a target');
    expect(prompt()).toContain('again to roll');
    expect(roll()).toBeNull();
    click(area(16));
    expect(find('.tt-chance strong').textContent).toBe('74%');
    expect([...root.querySelectorAll('.tt-impact strong')].map(el => el.textContent)).toEqual([
      '4',
      '7',
    ]);
    expect(find('.tt-fighters').textContent).toContain('Survivor');
    expect(find('#dw-forecast').textContent).toContain('4 dice against Survivor with 3 dice');
    expect(find('.tt-guide').textContent).toContain('Connected');
    expect(find('.tt-bridge').textContent).toBe('If captured');
    expect(roll().textContent).toBe('Roll dice');
    click(area(11));
    expect(find('.tt-chance strong').textContent).toBe('94%');
    expect([...root.querySelectorAll('.tt-impact strong')].map(el => el.textContent)).toEqual([
      '4',
      '6',
    ]);
    expect(find('.tt-fighters').textContent).toContain('Conqueror');
    expect(store.getState().gameState).toBe(initial);
    expect(renderer.battle.play).not.toHaveBeenCalled();
  });

  it('keeps Roll dice available and omits the shortcut hint when reselect is off', () => {
    set({ preferences: { rollOnReselect: 'off' } });
    click(area(1));
    expect(prompt()).toContain('preview the attack');
    expect(prompt()).not.toContain('again to roll');
    click(area(16));
    click(area(16));
    expect(renderer.battle.play).not.toHaveBeenCalled();
    expect(roll().textContent).toBe('Roll dice');
  });

  it.each(['Roll dice', 'Reselect'])('%s rolls once and focuses the target', async action => {
    const { history } = store.getState().gameState;
    pick();
    const button = action === 'Roll dice' ? roll() : area(16);
    button.focus();
    click(button);
    expect(document.activeElement).toBe(area(16));
    expect(prompt()).toContain('Rolling dice');
    expect(roll()).toBeNull();
    expect(renderer.battle.play).toHaveBeenCalledOnce();
    expect(renderer.update).not.toHaveBeenCalled();
    expect(find('.tt-group strong').textContent).toBe('4 connected');
    expect(area(16).textContent).toContain('owned by Survivor');
    expect(store.getState().gameState.history).toHaveLength(history.length + 1);
    expect(end().getAttribute('aria-disabled')).toBe('true');
    expect(end().tabIndex).toBe(0);
    expect(end().hasAttribute('aria-keyshortcuts')).toBe(false);
    expect(end().title).toBe('');
    click(end());
    expect(controller.endHumanTurn).not.toHaveBeenCalled();
    await act(async () => {
      battle.resolve();
      await Promise.resolve();
    });
    expect(renderer.update).toHaveBeenCalledOnce();
    expect(area(16).textContent).toContain('yours');
    expect(prompt()).toContain('Captured · 20 to 12');
    expect(prompt()).toContain('Choose another stack');
    expect(find('.tt-group strong').textContent).toBe('7 connected');
    expect(end().getAttribute('aria-keyshortcuts')).toBe('E');
    expect(end().title).toContain('(E)');
    click(end());
    expect(controller.endHumanTurn).toHaveBeenCalledOnce();
  });

  it('clears back to the source without requiring a roll, including keyboard focus', () => {
    pick();
    click(find('.tt-clear'));
    expect(document.activeElement).toBe(area(1));
    expect(store.getState().attackPreview).toBeNull();
    expect(prompt()).toContain('Choose your stack');
    expect(renderer.update).not.toHaveBeenCalled();
  });

  it('keeps focus off the hidden keyboard buttons for pointer activation', () => {
    pick();
    act(() =>
      find('.tt-clear').dispatchEvent(new MouseEvent('click', { detail: 1, bubbles: true }))
    );
    expect(document.activeElement).not.toBe(area(1));
    expect(prompt()).toContain('Choose your stack');
  });

  it('can inspect a group and return to the same preview without disturbing its odds', () => {
    pick();
    const preview = store.getState().attackPreview;
    click(find('.tt-group'));
    expect(prompt()).toContain('4 connected lands');
    expect(find('.tt-group').getAttribute('aria-pressed')).toBe('true');
    expect(find('.tt-player[data-target]')).toBeNull();
    expect(roll()).toBeNull();
    expect(find('.tt-guide').textContent).toBe('Clear');
    expect(find('.tt-dock .tt-clear')).toBeNull();
    click(find('.tt-clear'));
    expect(document.activeElement).toBe(area(16));
    expect(store.getState().attackPreview).toBe(preview);
    expect(find('.tt-group').getAttribute('aria-pressed')).toBe('false');
    expect(find('.tt-chance strong').textContent).toBe('74%');
  });

  it('switches palettes and hides only the connection legend with connections off', () => {
    pick();
    const colors = () =>
      [...root.querySelectorAll('.tt-fighter')].map(el => el.style.getPropertyValue('--seat'));
    expect(colors()).toEqual([PLAYER_COLORS_CSS[0], PLAYER_COLORS_CSS[3]]);
    set({ preferences: { colorBlindMode: true, showConnections: 'off' } });
    expect(colors()).toEqual([COLORBLIND_PLAYER_COLORS_CSS[0], COLORBLIND_PLAYER_COLORS_CSS[3]]);
    expect(find('.tt-bridge')).toBeNull();
    expect(find('.tt-guide').textContent).toBe('Clear');
    expect(roll()).toBeTruthy();
  });

  it.each([
    ['dice', 1],
    ['stacks', 1],
    ['angled', 1],
    ['face-on', 2],
    ['number', null],
  ])(
    'keeps exact counts and the same pending attack when switching to %s',
    (diceDisplayMode, row) => {
      pick();
      const preview = store.getState().attackPreview;
      set({ preferences: { diceDisplayMode } });
      const images = [...root.querySelectorAll('.tt-fighter image')];
      if (row === null) {
        expect(images).toHaveLength(0);
        expect(root.querySelectorAll('.tt-fighter circle')).toHaveLength(2);
      } else {
        expect(images.map(image => image.parentNode.getAttribute('viewBox'))).toEqual([
          `0 ${row} 1 1`,
          `3 ${row} 1 1`,
        ]);
      }
      expect([...root.querySelectorAll('.tt-fighter text')].map(text => text.textContent)).toEqual([
        '4',
        '3',
      ]);
      expect(store.getState().attackPreview).toBe(preview);
      expect(find('.tt-group').getAttribute('aria-pressed')).toBe('false');
      expect(find('.tt-chance strong').textContent).toBe('74%');
    }
  );

  it('shows a failed attack, then the no-attack prompt at the end of a turn', () => {
    const game = store.getState().gameState;
    const last = {
      type: 'ATTACK',
      result: { success: false, attackerRoll: { total: 7 }, defenderRoll: { total: 7 } },
    };
    set({ gameState: { ...game, history: [last] }, noValidMoves: true });
    expect(prompt()).toContain('Defender held · 7 to 7');
    expect(prompt()).toContain('No attacks available');
    set({ gameState: game });
    expect(prompt()).toContain('End your turn to reinforce');
    set({ noValidMoves: false });
    expect(prompt()).toContain('Choose your stack');
  });

  it('waits for the previous seat’s reinforcements without calling them the player’s', async () => {
    vi.useFakeTimers();
    const land = holdReinforcements();
    // Turn order is [0, 2, 1, 3], so Survivor (seat 3) plays just before the player.
    const { gameState: game, preferences } = store.getState();
    set({
      gameState: { ...game, currentPlayerIndex: game.turnOrder.indexOf(3) },
      awaitingInput: null,
      preferences: { ...preferences, reducedMotion: 'off' },
    });
    // No bot is loaded for seat 3, so the controller ends its turn at once.
    act(() => controller.acceptMap());
    const { gameState, awaitingInput } = store.getState();
    expect(gameState.turnOrder[gameState.currentPlayerIndex]).toBe(0);
    expect(awaitingInput).toBeNull();
    expect(renderer.animateReinforcements).toHaveBeenCalledWith([
      { areaId: 16, oldDice: 3, newDice: 5 },
    ]);
    expect(gameState.areas[16].owner).toBe(3);
    expect(store.getState().reinforcingPlayer).toBe(3);
    expect(prompt()).toContain('Survivor is reinforcing…');
    expect(prompt()).toContain('Placing dice on their territories.');
    expect(prompt()).not.toContain('your territories');
    expect(end().getAttribute('aria-disabled')).toBe('true');
    // The dice have landed, but the turn has not opened yet: still Survivor's line.
    await act(async () => {
      land();
      await vi.advanceTimersByTimeAsync(50);
    });
    expect(prompt()).toContain('Survivor is reinforcing…');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });
    expect(store.getState().awaitingInput).toBe('selectFrom');
    expect(store.getState().reinforcingPlayer).toBeNull();
    expect(prompt()).toContain('Choose your stack');
  });

  it('calls the player’s own reinforcements theirs, then names the next bot’s', async () => {
    vi.useFakeTimers();
    const land = holdReinforcements();
    const { preferences } = store.getState();
    set({ preferences: { ...preferences, reducedMotion: 'off' } });
    act(() => endTurnForReal());
    await act(async () => {
      await Promise.resolve();
    });
    // The store has already handed the turn to Blitz, but these dice are the player's.
    const { gameState } = store.getState();
    expect(gameState.turnOrder[gameState.currentPlayerIndex]).toBe(2);
    expect(renderer.animateReinforcements).toHaveBeenCalledOnce();
    expect(prompt()).toContain('Reinforcing…');
    expect(prompt()).toContain('Placing dice on your territories.');
    expect(prompt()).not.toContain('is thinking');
    // No bot is loaded for Blitz, so it ends its turn as soon as it opens.
    await act(async () => {
      land();
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(renderer.animateReinforcements).toHaveBeenCalledTimes(2);
    expect(store.getState().reinforcingPlayer).toBe(2);
    expect(prompt()).toContain('Blitz is reinforcing…');
    expect(prompt()).toContain('Placing dice on their territories.');
  });

  it('names the reinforcing bot to a spectator', () => {
    holdReinforcements();
    const { gameState: game, preferences } = store.getState();
    set({
      gameState: { ...game, currentPlayerIndex: game.turnOrder.indexOf(3) },
      humanPlayerIndex: null,
      awaitingInput: null,
      preferences: { ...preferences, reducedMotion: 'off' },
    });
    act(() => controller.acceptMap());
    const { gameState } = store.getState();
    expect(gameState.turnOrder[gameState.currentPlayerIndex]).toBe(0);
    expect(store.getState().reinforcingPlayer).toBe(3);
    expect(prompt()).toContain('Survivor is reinforcing…');
    expect(prompt()).not.toContain('your territories');
    // Seat 0 is a bot like any other once nobody is playing it.
    set({ reinforcingPlayer: 0, playerNames: ['Defensive', 'Conqueror', 'Blitz', 'Survivor'] });
    expect(prompt()).toContain('Defensive is reinforcing…');
  });

  it('says the turn is about to open in the moment before input is armed', () => {
    set({ awaitingInput: null });
    expect(prompt()).toContain('Your turn');
    expect(prompt()).toContain('Getting the board ready…');
    expect(prompt()).not.toContain('Reinforcing');
  });

  it('names the active bot by turn order without offering human actions', () => {
    const game = store.getState().gameState;
    set({ gameState: { ...game, currentPlayerIndex: 1 }, awaitingInput: null });
    expect(prompt()).toContain('Blitz is thinking');
    expect(end()).toBeNull();
    expect(roll()).toBeNull();
    set({ playerNames: [] });
    expect(prompt()).toContain('Player 3 is thinking');
  });

  it('reports the victor during the celebration after the final roll', () => {
    const game = store.getState().gameState;
    set({
      gameState: { ...game, phase: 'gameOver', winner: 0 },
      awaitingInput: null,
      animationPhase: 'battle',
    });
    expect(prompt()).toContain('Rolling dice');
    set({ animationPhase: 'idle' });
    expect(prompt()).toContain('You win!');
    set({ gameState: { ...game, phase: 'gameOver', winner: 2, currentPlayerIndex: 1 } });
    expect(prompt()).toContain('Blitz wins!');
  });

  it('offers no roll when all the player can do is inspect one land or end the turn', () => {
    set({ noValidMoves: true, supplyGroup: { ids: [1], links: [] } });
    expect(prompt()).toContain('1 connected land');
    expect(roll()).toBeNull();
    click(end());
    expect(controller.endHumanTurn).toHaveBeenCalledOnce();
  });
});
