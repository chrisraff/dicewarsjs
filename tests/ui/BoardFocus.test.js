// @vitest-environment jsdom
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { BoardFocus } from '../../src/ui/BoardFocus.jsx';
import { createGameStore } from '../../src/store/GameStore.js';

import { uiHost, makeGameState } from './fixtures.js';

const container = uiHost();

function renderBoard(stateOverrides = {}, onSelect = vi.fn()) {
  const store = createGameStore({
    screen: 'playing',
    gameState: makeGameState(),
    humanPlayerIndex: 0,
    playerNames: ['You', 'Blitz'],
    ...stateOverrides,
  });

  act(() => {
    render(h(BoardFocus, { store, onSelect }), container);
  });
  return { store, onSelect };
}

const group = () => container.querySelector('[role="application"]');
const buttons = () => [...container.querySelectorAll('button')];
const button = id => container.querySelector(`#dw-area-${id}`);

describe('BoardFocus — the group', () => {
  it('is an sr-only application group whose name carries the keys', () => {
    renderBoard();
    expect(group()).toBeTruthy();
    expect(group().getAttribute('aria-label')).toBe(
      'Game board. Arrow keys move between territories. Enter selects a source or previews a target. Tab to Roll dice to attack. E ends your turn.'
    );
    expect(group().classList.contains('sr-only')).toBe(true);
  });

  it('blocks held activation keys while keeping native presses and arrow repeats', () => {
    renderBoard({ selectedFrom: 1, selectedTo: 2, attackPreview: { from: 1, to: 2 } });
    const keydown = (key, repeat) => {
      const event = new KeyboardEvent('keydown', { key, repeat, bubbles: true, cancelable: true });
      button(2).dispatchEvent(event);
      return event.defaultPrevented;
    };
    for (const key of ['Enter', ' ']) {
      expect(keydown(key, false)).toBe(false);
      expect(keydown(key, true)).toBe(true);
    }
    expect(keydown('ArrowRight', true)).toBe(false);
  });

  it('renders one button per live territory, in ascending id', () => {
    renderBoard();
    expect(buttons().map(b => b.id)).toEqual(['dw-area-1', 'dw-area-2', 'dw-area-3']);
    // Inside a form-less page the default would already be "submit"; be explicit
    // anyway, since a stray <form> ancestor would then submit on Enter.
    expect(buttons().every(b => b.getAttribute('type') === 'button')).toBe(true);
  });

  /*
   * The engine's `areas` is a dense `Area[]` whose unused slots are truthy
   * sentinels with `size: 0`, so `!area` alone would let the sentinel at index 2
   * through and announce "Territory 2" for something that is not on the board.
   */
  it('renders nothing for the empty slots of a dense area array', () => {
    renderBoard({
      gameState: makeGameState({
        areas: [
          { id: 0, size: 0, owner: -1, dice: 0, neighborAreaIds: [] },
          { id: 1, size: 5, owner: 0, dice: 3, neighborAreaIds: [2] },
          { id: 2, size: 0, owner: -1, dice: 0, neighborAreaIds: [] },
          { id: 3, size: 4, owner: 1, dice: 2, neighborAreaIds: [1] },
        ],
      }),
    });
    expect(buttons().map(b => b.id)).toEqual(['dw-area-1', 'dw-area-3']);
  });

  // A spectator has no keyboard board — KeyboardController bails on the same
  // condition — and without a game there is no board at all.
  it('renders nothing without a game or without a human seat', () => {
    renderBoard({ gameState: null });
    expect(container.innerHTML).toBe('');
    act(() => render(null, container));

    renderBoard({ humanPlayerIndex: null });
    expect(container.innerHTML).toBe('');
  });
});

describe('BoardFocus — the board state in the name', () => {
  /**
   * A board with every row of the table on it, for player 0:
   *   1 — 3 dice, enemy 2 next door         → a source, and the one picked below
   *   2 — the opponent's, adjacent to 1      → reachable from 1
   *   3 — a single die                       → never a source, whatever is next door
   *   4 — the opponent's, nowhere near 1     → not reachable from 1
   *   5 — 2 dice, enemy 4 next door          → a second source
   *   6 — 2 dice, hemmed in by 3             → the dead end
   */
  function makeBoard(overrides = {}) {
    return makeGameState({
      areas: [
        { size: 0, owner: -1, dice: 0, neighborAreaIds: [] },
        { size: 5, owner: 0, dice: 3, neighborAreaIds: [2, 3, 5] },
        { size: 5, owner: 1, dice: 2, neighborAreaIds: [1, 3] },
        { size: 5, owner: 0, dice: 1, neighborAreaIds: [1, 2] },
        { size: 5, owner: 1, dice: 2, neighborAreaIds: [5] },
        { size: 5, owner: 0, dice: 2, neighborAreaIds: [1, 4] },
        { size: 5, owner: 0, dice: 2, neighborAreaIds: [3] },
      ],
      ...overrides,
    });
  }

  it('marks the territories that can attack, and says why the others cannot', () => {
    renderBoard({ gameState: makeBoard() });

    expect(button(1).textContent).toBe('Territory 1, yours, 3 dice, can attack');
    expect(button(5).textContent).toBe('Territory 5, yours, 2 dice, can attack');
    expect(button(6).textContent).toBe('Territory 6, yours, 2 dice, no enemy neighbor');
    // A single die says it already — nothing to add.
    expect(button(3).textContent).toBe('Territory 3, yours, 1 die');
    // Nothing is aimed at anything yet, so an opponent's territory is just theirs.
    expect(button(2).textContent).toBe('Territory 2, owned by Blitz, 2 dice');
    expect(button(4).textContent).toBe('Territory 4, owned by Blitz, 2 dice');
  });

  it('names the selection and sorts the enemies into targets once a source is picked', () => {
    renderBoard({ gameState: makeBoard(), selectedFrom: 1, preferences: { boardHints: 'off' } });

    expect(button(1).textContent).toBe('Territory 1, yours, 3 dice, selected');
    expect(button(2).textContent).toBe('Territory 2, owned by Blitz, 2 dice, valid target');
    expect(button(4).textContent).toBe('Territory 4, owned by Blitz, 2 dice, not a valid target');
    // The other source keeps its clause: Enter there re-picks rather than attacks.
    expect(button(5).textContent).toBe('Territory 5, yours, 2 dice, can attack');
    expect(button(3).textContent).toBe('Territory 3, yours, 1 die');
  });

  it('keeps other legal targets available and moves the single Tab stop with the preview', () => {
    const board = makeBoard();
    board.areas[1].neighborAreaIds.push(4);
    board.areas[4].neighborAreaIds.push(1);
    const { store, onSelect } = renderBoard({ gameState: board, selectedFrom: 1 });
    // A legal neighbor may never be the closest to any of the arrow
    // directions. Both choices are also reachable by Tab.
    expect(button(2).tabIndex).toBe(0);
    expect(button(4).tabIndex).toBe(0);
    const target = button(2);
    target.focus();

    act(() => store.setState({ selectedTo: 2, attackPreview: { from: 1, to: 2 } }));
    expect(document.activeElement).toBe(target);
    expect(buttons().filter(b => b.tabIndex === 0)).toEqual([target]);
    expect(target.textContent).toBe('Territory 2, owned by Blitz, 2 dice, selected target');
    expect(button(4).textContent).toBe('Territory 4, owned by Blitz, 2 dice, valid target');

    act(() => button(4).click());
    expect(onSelect).toHaveBeenCalledWith(4);
    act(() => store.setState({ selectedTo: 4, attackPreview: { from: 1, to: 4 } }));
    expect(buttons().filter(b => b.tabIndex === 0)).toEqual([button(4)]);
    expect(button(4).textContent).toContain('selected target');
    expect(target.textContent).toBe('Territory 2, owned by Blitz, 2 dice, valid target');

    act(() => store.setState({ selectedFrom: null, selectedTo: null, attackPreview: null }));
    expect(buttons().filter(b => b.tabIndex === 0)).toEqual([
      button(1),
      button(3),
      button(5),
      button(6),
    ]);
    expect(document.activeElement).toBe(target);
  });

  it('names connected lands and suspends activation while inspecting the largest group', () => {
    const { store, onSelect } = renderBoard({
      selectedFrom: 1,
      selectedTo: 2,
      attackPreview: { from: 1, to: 2 },
      supplyGroup: { ids: [1, 3], links: [[1, 3]] },
    });
    expect(group().getAttribute('aria-label')).toContain('Escape returns to play');
    expect(button(1).textContent).toBe(
      'Territory 1, yours, 3 dice, in your largest connected group'
    );
    expect(button(3).textContent).toContain('in your largest connected group');
    expect(button(2).textContent).toBe('Territory 2, owned by Blitz, 2 dice');
    expect(buttons().every(b => b.getAttribute('aria-disabled') === 'true')).toBe(true);
    act(() => button(2).click());
    expect(onSelect).not.toHaveBeenCalled();

    act(() => store.setState({ supplyGroup: null }));
    expect(button(2).hasAttribute('aria-disabled')).toBe(false);
    expect(button(2).textContent).toContain('selected target');
    expect(button(2).tabIndex).toBe(0);
    act(() => button(2).click());
    expect(onSelect).toHaveBeenCalledWith(2);
  });

  it('leaves an unowned territory bare, even where the move list calls it a target', () => {
    const board = makeBoard();
    board.areas[1] = { ...board.areas[1], neighborAreaIds: [2, 3, 4, 5] };
    board.areas[4] = { ...board.areas[4], owner: -1, neighborAreaIds: [1, 5] };
    renderBoard({ gameState: board, selectedFrom: 1 });

    expect(button(4).textContent).toBe('Territory 4, unowned, 2 dice');
    // Non-vacuous: the same selection really is sorting the board into targets.
    expect(button(2).textContent).toBe('Territory 2, owned by Blitz, 2 dice, valid target');
  });

  it('names the two sides during the roll and suspends further target activation', () => {
    const { onSelect } = renderBoard({
      gameState: makeBoard(),
      selectedFrom: 1,
      selectedTo: 2,
      awaitingInput: null,
      animationPhase: 'battle',
    });
    expect(button(1).textContent).toBe('Territory 1, yours, 3 dice, attacking');
    expect(button(2).textContent).toBe('Territory 2, owned by Blitz, 2 dice, defending');
    expect(button(3).textContent).toBe('Territory 3, yours, 1 die');
    expect(button(2).getAttribute('aria-disabled')).toBe('true');
    act(() => button(2).click());
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('says nothing about the board on an AI turn', () => {
    renderBoard({
      gameState: makeBoard({ currentPlayerIndex: 1 }),
      selectedFrom: 2,
    });

    expect(button(1).textContent).toBe('Territory 1, yours, 3 dice');
    expect(button(2).textContent).toBe('Territory 2, owned by Blitz, 2 dice');
    expect(button(6).textContent).toBe('Territory 6, yours, 2 dice');
    expect(buttons().every(b => b.tabIndex === -1)).toBe(true);
  });

  it('runs the repeated owner name, the dice and the state into one name', () => {
    const board = makeBoard({ turnOrder: [0, 1, 2] });
    board.areas[4] = { ...board.areas[4], owner: 2 };
    renderBoard({
      gameState: board,
      playerNames: ['You', 'Balanced AI', 'Balanced AI'],
      selectedFrom: 1,
    });

    expect(button(2).textContent).toBe(
      'Territory 2, owned by Balanced AI, player 2, 2 dice, valid target'
    );
    expect(button(4).textContent).toBe(
      'Territory 4, owned by Balanced AI, player 3, 2 dice, not a valid target'
    );
  });
});

describe('BoardFocus — focus survives a re-render', () => {
  it('keeps DOM focus on a territory the opponent has just taken', () => {
    const { store } = renderBoard();
    const el = button(3);
    el.focus();
    const gameState = makeGameState();
    gameState.areas[3] = { ...gameState.areas[3], owner: 1, dice: 5 };
    act(() => store.setState({ gameState }));

    // Same element, still focused — and now out of the Tab order, with the name
    // rewritten in place rather than remounted.
    expect(button(3)).toBe(el);
    expect(document.activeElement).toBe(el);
    expect(el.getAttribute('tabindex')).toBe('-1');
    expect(el.textContent).toBe('Territory 3, owned by Blitz, 5 dice');
  });

  it('keeps DOM focus when the turn passes to a bot', () => {
    const { store } = renderBoard();
    const el = button(1);
    el.focus();

    act(() => store.setState({ gameState: makeGameState({ currentPlayerIndex: 1 }) }));

    expect(button(1)).toBe(el);
    expect(document.activeElement).toBe(el);
    expect(el.getAttribute('tabindex')).toBe('-1');
  });
});
