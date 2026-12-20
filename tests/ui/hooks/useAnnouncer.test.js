// @vitest-environment jsdom
/**
 * useAnnouncer / ScreenReaderAnnouncer tests
 *
 * Verifies that game state changes produce correct screen reader
 * announcements via the ARIA live region.
 */

import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { ScreenReaderAnnouncer } from '../../../src/ui/ScreenReaderAnnouncer.jsx';
import { createGameStore } from '../../../src/store/GameStore.js';

/*
 * ---------------------------------------------------------------------------
 * Helpers
 * ---------------------------------------------------------------------------
 */

function makeGameState(overrides = {}) {
  return {
    phase: 'playing',
    grid: { width: 28, height: 32, cellCount: 896 },
    turnOrder: [0, 1],
    currentPlayerIndex: 0,
    history: [],
    winner: null,
    areas: {
      0: null,
      1: { owner: 0, dice: 3, neighborAreaIds: [2, 3] },
      2: { owner: 1, dice: 2, neighborAreaIds: [1, 3] },
      3: { owner: 0, dice: 1, neighborAreaIds: [1, 2] },
    },
    players: [
      { id: 0, alive: true, territoryCount: 2 },
      { id: 1, alive: true, territoryCount: 1 },
    ],
    ...overrides,
  };
}

let container;

function renderAnnouncer(store) {
  container = document.createElement('div');
  document.body.appendChild(container);
  act(() => {
    render(h(ScreenReaderAnnouncer, { store }), container);
  });
  return {
    getText: () => container.querySelector('[aria-live]')?.textContent || '',
    getEl: () => container.querySelector('[aria-live]'),
  };
}

afterEach(() => {
  if (container) {
    act(() => {
      render(null, container);
    });
    if (container.parentNode) {
      document.body.removeChild(container);
    }
    container = null;
  }
});

/*
 * ---------------------------------------------------------------------------
 * Tests
 * ---------------------------------------------------------------------------
 */

describe('ScreenReaderAnnouncer', () => {
  let store;

  beforeEach(() => {
    store = createGameStore();
  });

  it('renders with correct ARIA attributes', () => {
    const { getEl } = renderAnnouncer(store);
    const el = getEl();
    expect(el).toBeTruthy();
    expect(el.getAttribute('aria-live')).toBe('polite');
    expect(el.getAttribute('aria-atomic')).toBe('true');
    // Not "log": one line replaced in place is advisory status, not an
    // append-only history of lines (#211 item 11). The explicit aria-live /
    // aria-atomic above pin the behaviour either way.
    expect(el.getAttribute('role')).toBe('status');
  });

  it('shows no announcement when game state is null', () => {
    store.setState({
      screen: 'playing',
      gameState: null,
      humanPlayerIndex: 0,
    });

    const { getText } = renderAnnouncer(store);
    expect(getText()).toBe('');
  });

  it('announces "Your turn" with territory count on human turn', () => {
    store.setState({
      screen: 'playing',
      awaitingInput: 'selectFrom',
      humanPlayerIndex: 0,
      gameState: makeGameState(),
    });

    const { getText } = renderAnnouncer(store);
    expect(getText()).toContain('Your turn');
    expect(getText()).toContain('2 territories');
    expect(getText()).toContain('Select a territory to attack from');
  });

  /*
   * A turn with no legal attack is a real board state, and the sighted player
   * is told about it (GameOverlay's instruction line). "Select a territory to
   * attack from" would send a screen-reader player round every one of their own
   * buttons to discover that none of them does anything — so the line says what
   * is true and names the way out.
   *
   * `noValidMoves` is the controller's own derivation from the engine, kept
   * independent of the boardHints preference (#196), which is why the hook reads
   * the store rather than the board.
   */
  it('names the dead end, and the way out of it, when no attack is legal', () => {
    store.setState({
      screen: 'playing',
      awaitingInput: 'selectFrom',
      humanPlayerIndex: 0,
      gameState: makeGameState(),
      noValidMoves: true,
    });

    const { getText } = renderAnnouncer(store);
    expect(getText()).toContain('Your turn');
    expect(getText()).toContain('2 territories');
    expect(getText()).toContain('No attacks available');
    expect(getText()).toContain('Press E to end your turn and reinforce');
    expect(getText()).not.toContain('Select a territory to attack from');
  });

  /*
   * It can arrive mid-turn on its own: a bot's capture can leave the human with
   * nothing legal while the screen, the phase and the turn all stay put, so the
   * flag has to be a dependency of the announcement rather than a passenger on
   * `awaitingInput`.
   */
  it('switches to the dead-end line when the board runs out mid-turn', () => {
    store.setState({
      screen: 'playing',
      awaitingInput: 'selectFrom',
      humanPlayerIndex: 0,
      gameState: makeGameState(),
    });
    const { getText } = renderAnnouncer(store);
    expect(getText()).toContain('Select a territory to attack from');

    act(() => store.setState({ noValidMoves: true }));

    expect(getText()).toContain('No attacks available');
  });

  /*
   * The prompt names the arrow keys because this is the moment a screen-reader
   * player has nothing else: every enemy territory is `tabindex="-1"`, so Tab
   * reaches no attack target at all.
   */
  it('announces the selectTo prompt with the arrow keys that reach a target', () => {
    store.setState({
      screen: 'playing',
      awaitingInput: 'selectTo',
      humanPlayerIndex: 0,
      gameState: makeGameState(),
    });

    const { getText } = renderAnnouncer(store);
    expect(getText()).toBe(
      'Select a neighboring enemy to preview an attack. Use the arrow keys or Tab to move.'
    );
  });

  /*
   * The prompt names the source and its dice because the player has just heard
   * exactly that name on the button they pressed — the comma shape is the
   * button's, so "3 dice" parses as the territory's rather than as something
   * about the attack.
   */
  it('names the selected source and its dice in the selectTo prompt', () => {
    store.setState({
      screen: 'playing',
      awaitingInput: 'selectTo',
      humanPlayerIndex: 0,
      selectedFrom: 1,
      gameState: makeGameState(),
    });

    const { getText } = renderAnnouncer(store);
    expect(getText()).toBe(
      'Territory 1 selected, 3 dice. Select a neighboring enemy to preview an attack. Use the arrow keys or Tab to move.'
    );
  });

  /*
   * A selection this hook cannot resolve to an area leaves the prompt bare
   * rather than half-said. The id comes from the store and the area from the
   * board published beside it; if the two ever disagree, the arrow keys are the
   * part of the line the player still needs.
   */
  it('leaves the prompt bare when the selection names no area on the board', () => {
    store.setState({
      screen: 'playing',
      awaitingInput: 'selectTo',
      humanPlayerIndex: 0,
      selectedFrom: 99,
      gameState: makeGameState(),
    });

    const { getText } = renderAnnouncer(store);
    expect(getText()).toBe(
      'Select a neighboring enemy to preview an attack. Use the arrow keys or Tab to move.'
    );
  });

  /*
   * Changing your mind about the source is the one thing a player can do in
   * this phase that the region would otherwise not report at all: the screen is
   * on the same phase, the same turn, the same board — only the selection moved.
   * That is what puts the selection in the turn effect's deps — as
   * `promptSource`, the selection gated on the prompt being up; re-picking the
   * SAME source produces the same string, which is a no-op, which is right.
   */
  it('re-speaks the prompt when the source is re-picked', () => {
    store.setState({
      screen: 'playing',
      awaitingInput: 'selectTo',
      humanPlayerIndex: 0,
      selectedFrom: 1,
      gameState: makeGameState({
        areas: {
          0: null,
          1: { owner: 0, dice: 3, neighborAreaIds: [2, 3] },
          2: { owner: 1, dice: 2, neighborAreaIds: [1, 3] },
          3: { owner: 0, dice: 2, neighborAreaIds: [1, 2] },
        },
      }),
    });

    const { getText } = renderAnnouncer(store);
    expect(getText()).toContain('Territory 1 selected, 3 dice.');

    act(() => store.setState({ selectedFrom: 3 }));
    expect(getText()).toBe(
      'Territory 3 selected, 2 dice. Select a neighboring enemy to preview an attack. Use the arrow keys or Tab to move.'
    );
  });

  it('announces each preview, the effect of a win and how to confirm it', () => {
    const preview = {
      from: 1,
      to: 2,
      attackerDice: 3,
      defenderDice: 2,
      probability: 0.776,
      currentReinforcements: 2,
      projectedReinforcements: 3,
    };
    store.setState({
      screen: 'playing',
      awaitingInput: 'selectTo',
      gameState: makeGameState(),
      selectedFrom: 1,
      selectedTo: 2,
      attackPreview: preview,
    });
    const { getText } = renderAnnouncer(store);
    expect(getText()).toBe(
      'Preview. Territory 1 with 3 dice against territory 2 with 2 dice. Your chance to win is 78%. On a win, reinforcements rise from 2 to 3 dice. Select this target again to attack, or press Tab to reach Roll dice.'
    );
    act(() => store.setState({ preferences: { rollOnReselect: 'off' } }));
    expect(getText()).toContain('Choose another target or press Tab to reach Roll dice.');
    expect(getText()).not.toContain('again to attack');
    act(() =>
      store.setState({
        selectedTo: 4,
        attackPreview: {
          ...preview,
          to: 4,
          defenderDice: 1,
          probability: 0.999,
          projectedReinforcements: 2,
        },
      })
    );
    expect(getText()).toBe(
      'Preview. Territory 1 with 3 dice against territory 4 with 1 die. Your chance to win is over 99%. On a win, reinforcements stay at 2 dice. Choose another target or press Tab to reach Roll dice.'
    );
    act(() => store.setState({ attackPreview: { ...preview, probability: 0.001 } }));
    expect(getText()).toContain('Your chance to win is less than 1%');
    act(() => store.setState({ attackPreview: null, selectedTo: null }));
    expect(getText()).toContain('Territory 1 selected, 3 dice. Select a neighboring enemy');
  });

  it('announces the inspected group, then restores the pending attack prompt', () => {
    store.setState({
      screen: 'playing',
      awaitingInput: 'selectTo',
      gameState: makeGameState(),
      selectedFrom: 1,
      selectedTo: 2,
      attackPreview: {
        from: 1,
        to: 2,
        attackerDice: 3,
        defenderDice: 2,
        probability: 0.776,
        currentReinforcements: 2,
        projectedReinforcements: 3,
      },
    });
    const { getText } = renderAnnouncer(store);
    const preview = getText();
    expect(preview).toContain('Your chance to win is 78%');
    act(() => store.setState({ supplyGroup: { ids: [1, 3], links: [[1, 3]] } }));
    expect(getText()).toBe(
      'Largest connected group. 2 territories would earn 2 dice at turn end. Press Escape to return to play.'
    );
    act(() => store.setState({ supplyGroup: { ids: [1], links: [] } }));
    expect(getText()).toContain('1 territory would earn 1 die at turn end');
    act(() => store.setState({ supplyGroup: null }));
    expect(getText()).toBe(preview);
  });

  it('announces the AI by its bot name on a non-human turn', () => {
    store.setState({
      screen: 'playing',
      awaitingInput: null,
      humanPlayerIndex: 0,
      playerNames: ['You', 'Blitz'],
      gameState: makeGameState({ currentPlayerIndex: 1 }),
    });

    const { getText } = renderAnnouncer(store);
    expect(getText()).toContain('Blitz is thinking');
    expect(getText()).not.toContain('Player 2');
  });

  it('falls back to the seat number when no player names are recorded', () => {
    store.setState({
      screen: 'playing',
      awaitingInput: null,
      humanPlayerIndex: 0,
      playerNames: [],
      gameState: makeGameState({ currentPlayerIndex: 1 }),
    });

    const { getText } = renderAnnouncer(store);
    expect(getText()).toContain('Player 2 is thinking');
  });

  // Names are indexed by seat (turnOrder[currentPlayerIndex]), not by turn slot — real games
  // shuffle turnOrder, and the identity-order fixture above cannot tell the two apart.
  it('names the seat whose turn it is under a shuffled turn order', () => {
    store.setState({
      screen: 'playing',
      awaitingInput: null,
      humanPlayerIndex: 0,
      playerNames: ['You', 'Blitz'],
      gameState: makeGameState({ turnOrder: [1, 0], currentPlayerIndex: 0 }),
    });

    const { getText } = renderAnnouncer(store);
    expect(getText()).toContain('Blitz is thinking');
  });

  // A live region has no color to tell two seats running the same bot apart (the visual
  // label's disambiguator), so a repeated name is spoken with its seat number — the whole
  // Standard lineup is Balanced AI. A unique name is spoken bare (see the Blitz cases).
  it('speaks the seat number too when the lineup repeats the bot name', () => {
    store.setState({
      screen: 'playing',
      awaitingInput: null,
      humanPlayerIndex: 0,
      playerNames: ['You', 'Balanced AI', 'Balanced AI'],
      gameState: makeGameState({
        turnOrder: [0, 1, 2],
        currentPlayerIndex: 2,
        players: [
          { id: 0, alive: true, territoryCount: 2 },
          { id: 1, alive: true, territoryCount: 1 },
          { id: 2, alive: true, territoryCount: 1 },
        ],
      }),
    });

    const { getText } = renderAnnouncer(store);
    expect(getText()).toContain('Balanced AI, player 3, is thinking.');
  });

  // The effect must re-run on a lineup change alone: two back-to-back games can agree on
  // every other dependency (screen, turn index, human seat, winner, phase) and differ only in
  // who sits where — without `playerNames` in the deps the old game's bot would be announced.
  it('re-announces when the lineup changes under the same turn state', () => {
    store.setState({
      screen: 'playing',
      awaitingInput: null,
      humanPlayerIndex: 0,
      playerNames: ['You', 'Blitz'],
      gameState: makeGameState({ currentPlayerIndex: 1 }),
    });

    const { getText } = renderAnnouncer(store);
    expect(getText()).toContain('Blitz is thinking');

    act(() => store.setState({ playerNames: ['You', 'Conqueror'] }));
    expect(getText()).toContain('Conqueror is thinking');
  });

  it('announces a human win as "You win!"', () => {
    store.setState({
      screen: 'gameOver',
      awaitingInput: null,
      humanPlayerIndex: 0,
      playerNames: ['You', 'Blitz'],
      gameState: makeGameState({ winner: 0 }),
    });

    const { getText } = renderAnnouncer(store);
    expect(getText()).toContain('Game over. You win!');
  });

  it('announces a bot win by its bot name', () => {
    store.setState({
      screen: 'gameOver',
      awaitingInput: null,
      humanPlayerIndex: 0,
      playerNames: ['You', 'Blitz'],
      gameState: makeGameState({ winner: 1 }),
    });

    const { getText } = renderAnnouncer(store);
    expect(getText()).toContain('Game over. Blitz wins!');
  });

  it('announces a bot win with its seat number when the lineup repeats the name', () => {
    store.setState({
      screen: 'gameOver',
      awaitingInput: null,
      humanPlayerIndex: 0,
      playerNames: ['You', 'Balanced AI', 'Balanced AI'],
      gameState: makeGameState({ winner: 2 }),
    });

    const { getText } = renderAnnouncer(store);
    expect(getText()).toContain('Game over. Balanced AI, player 3, wins!');
  });

  it('announces battle result', () => {
    store.setState({
      screen: 'playing',
      awaitingInput: 'selectFrom',
      humanPlayerIndex: 0,
      gameState: makeGameState(),
      battleResult: {
        success: true,
        attackerRoll: { values: [3, 4], total: 7 },
        defenderRoll: { values: [2, 1], total: 3 },
      },
    });

    const { getText } = renderAnnouncer(store);
    expect(getText()).toContain('7');
    expect(getText()).toContain('3');
    expect(getText()).toContain('Success');
  });

  it('updates announcement reactively when store changes', () => {
    store.setState({
      screen: 'playing',
      awaitingInput: 'selectFrom',
      humanPlayerIndex: 0,
      gameState: makeGameState(),
    });

    const { getText } = renderAnnouncer(store);
    expect(getText()).toContain('Your turn');

    // Transition to game over
    act(() => {
      store.setState({
        screen: 'gameOver',
        gameState: makeGameState({ winner: 0 }),
      });
    });

    expect(getText()).toContain('Game over');
  });

  /*
   * -------------------------------------------------------------------------
   * The region is mounted on every screen (#211 item 9)
   *
   * App used to render the announcer inside the `playing` and `gameOver`
   * branches of its screen switch, so the hook only ever ran over a live game
   * and could read the store without asking which screen was up. It now lives
   * outside the switch — one node, mounted for the whole session, because a
   * live region that appears already populated is frequently not announced at
   * all. That hands the hook two new jobs: say nothing on the screens that are
   * not a game, and clear itself on the way out so the next game's identical
   * line is a change the assistive tech can see.
   * -------------------------------------------------------------------------
   */

  it('says nothing over the map preview, where the first seat may be a bot', () => {
    /* The exact shape the controller leaves behind at mapPreview: a complete
       fresh gameState, awaitingInput null, and a turn order that can open on a
       bot — which is the "is thinking" branch's own precondition. Nobody is
       playing yet, so nobody is thinking out loud. */
    store.setState({
      screen: 'mapPreview',
      awaitingInput: null,
      humanPlayerIndex: 0,
      playerNames: ['You', 'Blitz'],
      gameState: makeGameState({ currentPlayerIndex: 1 }),
    });

    const { getText } = renderAnnouncer(store);
    expect(getText()).toBe('');
  });

  /*
   * SPECTATE from the game-over card puts the screen back on 'playing' and
   * nulls the human seat, and none of the branches below the guards match without one
   * — so whatever the last line was would sit in the region for the whole
   * spectated game. The region used to be remounted by App's screen switch,
   * which cleared it as a side effect; since #211 item 9 it is one node for the
   * session and the hook has to do it itself.
   */
  it('clears the line when the seat goes away (spectate)', () => {
    store.setState({
      screen: 'playing',
      awaitingInput: null,
      humanPlayerIndex: 0,
      playerNames: ['You', 'Blitz'],
      gameState: makeGameState({ currentPlayerIndex: 1 }),
    });

    const { getText } = renderAnnouncer(store);
    expect(getText()).toContain('Blitz is thinking');

    act(() => store.setState({ humanPlayerIndex: null }));
    expect(getText()).toBe('');
  });

  /*
   * ...but the seatless guard sits BELOW the game-over branch, so a spectated
   * game still ends out loud. That line names a bot rather than a seat, so it is
   * as true for a watcher as for a player — and it was announced before the
   * guard existed, which is what makes this a pin rather than a new feature.
   */
  it('still announces the winner of a spectated game', () => {
    store.setState({
      screen: 'gameOver',
      awaitingInput: null,
      humanPlayerIndex: null,
      playerNames: ['Conqueror', 'Blitz'],
      gameState: makeGameState({ winner: 1 }),
    });

    const { getText } = renderAnnouncer(store);
    expect(getText()).toBe('Game over. Blitz wins!');
  });

  it('does not speak a leftover battle result on the title screen', () => {
    /* A battle result still in the store while the screen is not a game screen.
       No path arranges that today — goToTitle nulls battleResult in the same
       setState that changes the screen — so this is the guard held to rather
       than a leftover anyone can produce. The line would be about a board that
       is no longer on screen. */
    store.setState({
      screen: 'title',
      awaitingInput: null,
      humanPlayerIndex: 0,
      gameState: makeGameState(),
      battleResult: {
        success: true,
        attackerRoll: { values: [3, 4], total: 7 },
        defenderRoll: { values: [2, 1], total: 3 },
      },
    });

    const { getText } = renderAnnouncer(store);
    expect(getText()).toBe('');
  });

  /*
   * The other half of that guard, and the reason the battle effect's deps are
   * `[battleResult]` alone: the attack that WINS the game. Were the result still
   * in the store when the screen flips — both effects live over the same store,
   * the battle effect the later of the two — then with `screen` in its deps it
   * would re-run on the flip and overwrite "Game over. You win!" with the attack
   * line that produced it. Deps of `[battleResult]` mean the closure runs only
   * on the render where the result itself changed.
   *
   * The controller nulls `battleResult` before `triggerGameOver` on both attack
   * paths, so that ordering is arranged here by hand: what this pins is the deps
   * list against an exhaustive-deps "fix", which the source comment also argues.
   * It is what makes that "fix" fail rather than ship.
   */
  it('does not let the last battle line overwrite the game-over line', () => {
    store.setState({
      screen: 'playing',
      awaitingInput: 'selectFrom',
      humanPlayerIndex: 0,
      playerNames: ['You', 'Blitz'],
      gameState: makeGameState(),
    });
    const { getText } = renderAnnouncer(store);
    act(() =>
      store.setState({
        battleResult: {
          success: true,
          attackerRoll: { values: [3, 4], total: 7 },
          defenderRoll: { values: [2, 1], total: 3 },
        },
      })
    );
    expect(getText()).toBe('Attack: rolled 7 vs 3. Success.');

    // The attack that won the game: battleResult is unchanged, only the screen flips.
    act(() =>
      store.setState({
        screen: 'gameOver',
        awaitingInput: null,
        gameState: makeGameState({ winner: 0 }),
      })
    );
    expect(getText()).toBe('Game over. You win!');
  });

  it('clears the line when a game screen is left', () => {
    store.setState({
      screen: 'gameOver',
      awaitingInput: null,
      humanPlayerIndex: 0,
      playerNames: ['You', 'Blitz'],
      gameState: makeGameState({ winner: 0 }),
    });

    const { getText } = renderAnnouncer(store);
    expect(getText()).toBe('Game over. You win!');

    act(() => store.setState({ screen: 'title', gameState: null }));
    expect(getText()).toBe('');
  });

  /*
   * Why the clear matters, in the one case that motivates it: setAnnouncement
   * with the string already in state is a no-op — no re-render, no DOM
   * mutation, nothing for a screen reader to notice — so on a persistent region
   * two games ending the same way would announce the first and stay silent for
   * the second. The intermediate '' asserted below IS the contract, not an
   * incidental step: it is what makes the second line a change.
   */
  it('makes an identical game-over line a fresh announcement in the next game', () => {
    store.setState({
      screen: 'gameOver',
      awaitingInput: null,
      humanPlayerIndex: 0,
      playerNames: ['You', 'Blitz'],
      gameState: makeGameState({ winner: 0 }),
    });

    const { getText } = renderAnnouncer(store);
    expect(getText()).toBe('Game over. You win!');

    act(() => store.setState({ screen: 'title', gameState: null }));
    expect(getText()).toBe('');

    act(() =>
      store.setState({
        screen: 'gameOver',
        gameState: makeGameState({ winner: 0 }),
      })
    );
    expect(getText()).toBe('Game over. You win!');
  });

  /*
   * -------------------------------------------------------------------------
   * Where the dice went (#211 item 10)
   * -------------------------------------------------------------------------
   *
   * The rolls alone leave a non-sighted player to arrow around the board after
   * every attack to find out what happened to it. The line says which territory
   * changed and what it is worth now, from the post-attack board the controller
   * publishes in the same write as the result — and the two seats on the result
   * are what tell the three cases apart, because the defender's is gone from the
   * board by the time the store is read: a won territory has already changed
   * hands.
   */

  /**
   * The store state both attack paths leave standing while the dice roll, with
   * the seats the controller records.
   */
  function attackState({ attacker, defender, success = true, atk = 7, def = 3, ...rest }) {
    return {
      screen: 'playing',
      awaitingInput: null,
      humanPlayerIndex: 0,
      playerNames: ['You', 'Blitz', 'Conqueror'],
      battleResult: {
        success,
        attacker,
        defender,
        attackerRoll: { values: [atk], total: atk },
        defenderRoll: { values: [def], total: def },
      },
      ...rest,
    };
  }

  it.each([true, false])(
    'delays the result to match the board, preserving no-move instructions (%s)',
    noValidMoves => {
      const after = makeGameState();
      after.areas[2].owner = 0;
      store.setState(
        attackState({
          attacker: 0,
          defender: 1,
          gameState: after,
          selectedFrom: 1,
          selectedTo: 2,
          animationPhase: 'battle',
        })
      );
      const { getText } = renderAnnouncer(store);
      expect(getText()).toBe('Rolling dice.');
      act(() =>
        store.setState({
          animationPhase: 'idle',
          battleResult: null,
          awaitingInput: 'selectFrom',
          selectedFrom: null,
          selectedTo: null,
          noValidMoves,
        })
      );
      expect(getText()).toContain('Attack: rolled 7 vs 3. Success. Territory 2 is yours, 2 dice.');
      expect(getText()).toContain(noValidMoves ? 'No attacks available' : 'Choose another stack');
    }
  );

  it('does not reveal the battle an AI abandoned when a new game replaced it', () => {
    store.setState(
      attackState({
        attacker: 1,
        defender: 0,
        gameState: makeGameState({ currentPlayerIndex: 1 }),
        selectedFrom: 2,
        selectedTo: 1,
        animationPhase: 'battle',
      })
    );
    const { getText } = renderAnnouncer(store);
    expect(getText()).toBe('Rolling dice.');
    act(() =>
      store.setState({
        gameState: makeGameState(),
        animationPhase: 'idle',
        battleResult: null,
        awaitingInput: 'selectFrom',
        selectedFrom: null,
        selectedTo: null,
      })
    );
    expect(getText()).toContain('Your turn');
    expect(getText()).not.toContain('lost');
  });

  it('announces a bot attack only after the defender has held', () => {
    store.setState(
      attackState({
        attacker: 1,
        defender: 0,
        success: false,
        atk: 3,
        def: 7,
        gameState: makeGameState({ currentPlayerIndex: 1 }),
        selectedFrom: 2,
        selectedTo: 1,
        animationPhase: 'battle',
      })
    );
    const { getText } = renderAnnouncer(store);
    expect(getText()).toBe('Rolling dice.');
    act(() =>
      store.setState({
        animationPhase: 'idle',
        battleResult: null,
        selectedFrom: null,
        selectedTo: null,
      })
    );
    expect(getText()).toBe(
      'Blitz attacks your territory 1: rolled 3 vs 7. Failed. Territory 1 holds.'
    );
  });

  /*
   * A bot's turn in the AI loop's real timing. After each roll the loop clears
   * the result and, with no await between, writes the next attack or calls
   * endTurn, so Preact renders the two writes as one: the hook never sees the
   * cleared result on its own. Each `act` below is one such render.
   */

  /** The engine's next board: the history copied, one new entry appended. */
  function played(board, overrides = {}) {
    const type = 'currentPlayerIndex' in overrides ? 'END_TURN' : 'ATTACK';
    return { ...board, ...overrides, history: [...board.history, { type }] };
  }

  const BOT_TURN = {
    screen: 'playing',
    awaitingInput: null,
    playerNames: ['You', 'Blitz', 'Conqueror'],
  };
  const SETTLE = {
    battleResult: null,
    animationPhase: 'idle',
    selectedFrom: null,
    selectedTo: null,
  };

  function botRoll(board, { from, to, ...result }) {
    return attackState({
      attacker: 1,
      defender: 0,
      ...result,
      gameState: board,
      selectedFrom: from,
      selectedTo: to,
      animationPhase: 'battle',
    });
  }

  function threePlayerBoard() {
    return makeGameState({
      turnOrder: [0, 1, 2],
      currentPlayerIndex: 1,
      players: [
        { id: 0, alive: true, territoryCount: 2 },
        { id: 1, alive: true, territoryCount: 1 },
        { id: 2, alive: true, territoryCount: 0 },
      ],
    });
  }

  it('speaks a settled bot roll when the next roll starts in the same render', () => {
    const start = threePlayerBoard();
    store.setState({ ...BOT_TURN, humanPlayerIndex: 0, gameState: start });
    const { getText } = renderAnnouncer(store);
    expect(getText()).toBe('Blitz is thinking.');

    const first = played(start);
    act(() => store.setState(botRoll(first, { from: 2, to: 1, success: false, atk: 3, def: 7 })));
    expect(getText()).toBe('Rolling dice.');

    act(() => {
      store.setState(SETTLE);
      store.setState(botRoll(played(first), { from: 2, to: 3, atk: 9, def: 2 }));
    });
    expect(getText()).toBe(
      'Blitz attacks your territory 1: rolled 3 vs 7. Failed. Territory 1 holds.'
    );

    act(() => store.setState(SETTLE));
    expect(getText()).toBe(
      'Blitz attacks your territory 3: rolled 9 vs 2. Success. Territory 3 lost.'
    );
  });

  it('speaks every roll of a bot turn, then the next bot, when endTurn shares the last render', () => {
    const lines = [];
    const start = threePlayerBoard();
    store.setState({ ...BOT_TURN, humanPlayerIndex: 0, gameState: start });
    const { getText } = renderAnnouncer(store);

    let board = played(start);
    act(() => store.setState(botRoll(board, { from: 2, to: 1, success: false, atk: 3, def: 7 })));
    expect(getText()).toBe('Rolling dice.');
    for (const roll of [
      { from: 2, to: 3, atk: 9, def: 2 },
      { from: 3, to: 1, atk: 8, def: 4 },
    ]) {
      board = played(board);
      act(() => {
        store.setState(SETTLE);
        store.setState(botRoll(board, roll));
      });
      lines.push(getText());
    }
    // endTurn publishes the next player's board straight after the last settle.
    act(() => {
      store.setState(SETTLE);
      store.setState({ gameState: played(board, { currentPlayerIndex: 2 }), awaitingInput: null });
    });
    lines.push(getText());

    expect(lines).toEqual([
      'Blitz attacks your territory 1: rolled 3 vs 7. Failed. Territory 1 holds.',
      'Blitz attacks your territory 3: rolled 9 vs 2. Success. Territory 3 lost.',
      'Blitz attacks your territory 1: rolled 8 vs 4. Success. Territory 1 lost. Conqueror is thinking.',
    ]);
  });

  it('speaks the last bot roll before your turn is armed', () => {
    const start = makeGameState({ currentPlayerIndex: 1 });
    store.setState({ ...BOT_TURN, humanPlayerIndex: 0, gameState: start });
    const { getText } = renderAnnouncer(store);

    const board = played(start);
    act(() => store.setState(botRoll(board, { from: 2, to: 3, atk: 9, def: 2 })));
    act(() => {
      store.setState(SETTLE);
      store.setState({ gameState: played(board, { currentPlayerIndex: 0 }), awaitingInput: null });
    });
    expect(getText()).toBe(
      'Blitz attacks your territory 3: rolled 9 vs 2. Success. Territory 3 lost.'
    );

    // startTurn arms input after the reinforcement flash: a separate render.
    act(() => store.setState({ awaitingInput: 'selectFrom' }));
    expect(getText()).toBe('Your turn. You have 2 territories. Select a territory to attack from.');
  });

  /*
   * A mid-game elimination has no celebration to await, so triggerGameOver
   * shows the screen in the render that clears the roll that knocked you out.
   */
  it('speaks the roll that eliminates you before the game-over line', () => {
    const start = threePlayerBoard();
    store.setState({ ...BOT_TURN, humanPlayerIndex: 0, gameState: start });
    const { getText } = renderAnnouncer(store);

    const board = played(start);
    act(() => store.setState(botRoll(board, { from: 2, to: 3, atk: 9, def: 2 })));
    act(() => {
      store.setState(SETTLE);
      store.setState({ screen: 'gameOver', humanEliminated: true, gameState: board });
    });
    expect(getText()).toBe(
      'Blitz attacks your territory 3: rolled 9 vs 2. Success. Territory 3 lost. Game over. You were eliminated.'
    );
  });

  /*
   * Spectated rolls all say "Attack: rolled …", and two in a row can match.
   * The region only speaks a change, so the repeat must not be the same string.
   */
  it('still speaks an identical roll that follows in a spectated game', () => {
    const start = makeGameState({ currentPlayerIndex: 1 });
    store.setState({ ...BOT_TURN, humanPlayerIndex: null, gameState: start });
    const { getText } = renderAnnouncer(store);
    const roll = { attacker: 1, defender: 0, humanPlayerIndex: null, animationPhase: 'battle' };

    let board = played(start);
    act(() => store.setState(attackState({ ...roll, gameState: board })));
    expect(getText()).toBe('Rolling dice.');
    const heard = [];
    for (let i = 0; i < 2; i++) {
      board = played(board);
      act(() => {
        store.setState(SETTLE);
        store.setState(attackState({ ...roll, gameState: board }));
      });
      heard.push(getText());
    }

    expect(heard[0]).toBe('Attack: rolled 7 vs 3. Success.');
    expect(heard[1]).not.toBe(heard[0]);
    expect(heard[1].trim()).toBe(heard[0]);
  });

  /*
   * The same-match rule must still refuse a roll from an abandoned game. Both
   * boards have played one attack, so only the history entries tell them apart:
   * a new game on the same seed makes equal entries, never the same ones.
   */
  it('does not speak a stale roll on a new game that has played as far', () => {
    const old = played(makeGameState({ currentPlayerIndex: 1 }));
    store.setState(botRoll(old, { from: 2, to: 1 }));
    const { getText } = renderAnnouncer(store);
    expect(getText()).toBe('Rolling dice.');

    const replacement = played(makeGameState({ currentPlayerIndex: 1 }));
    expect(replacement.history).toEqual(old.history);
    act(() => {
      store.setState(SETTLE);
      store.setState(botRoll(replacement, { from: 2, to: 3, atk: 9, def: 2 }));
    });
    expect(getText()).toBe('Rolling dice.');

    // The replacement's own roll is still spoken across its end of turn.
    act(() => {
      store.setState(SETTLE);
      store.setState({ gameState: played(replacement, { currentPlayerIndex: 0 }) });
    });
    expect(getText()).toBe(
      'Blitz attacks your territory 3: rolled 9 vs 2. Success. Territory 3 lost.'
    );
  });

  it('says what your won attack took and what it holds now', () => {
    store.setState(
      attackState({
        attacker: 0,
        defender: 1,
        selectedFrom: 1,
        selectedTo: 2,
        // The post-attack board: area 2 is the human's now, with the dice moved onto it.
        gameState: makeGameState({
          areas: {
            0: null,
            1: { owner: 0, dice: 1, neighborAreaIds: [2, 3] },
            2: { owner: 0, dice: 4, neighborAreaIds: [1, 3] },
            3: { owner: 0, dice: 1, neighborAreaIds: [1, 2] },
          },
        }),
      })
    );

    const { getText } = renderAnnouncer(store);
    expect(getText()).toBe('Attack: rolled 7 vs 3. Success. Territory 2 is yours, 4 dice.');
  });

  /*
   * The production sequence, rather than a store already holding the attack.
   * The write below is the AI loop's shape — the result, both selections and
   * the post-attack board in ONE setState — and the effect reads three of those
   * four from its closure, so they have to arrive in the same render: a hook
   * that saw the new result beside the old selection would name the territory
   * of the previous attack. The human path lands on the same render from the
   * other direction, with `selectedFrom` standing since the source click and
   * the other three written together.
   */
  it('reads the whole attack from the one write the controller makes', () => {
    store.setState({
      screen: 'playing',
      awaitingInput: 'selectFrom',
      humanPlayerIndex: 0,
      playerNames: ['You', 'Blitz'],
      gameState: makeGameState(),
    });

    const { getText } = renderAnnouncer(store);
    expect(getText()).toContain('Your turn');

    act(() =>
      store.setState(
        attackState({
          attacker: 0,
          defender: 1,
          selectedFrom: 1,
          selectedTo: 2,
          gameState: makeGameState({
            areas: {
              0: null,
              1: { owner: 0, dice: 1, neighborAreaIds: [2, 3] },
              2: { owner: 0, dice: 4, neighborAreaIds: [1, 3] },
              3: { owner: 0, dice: 1, neighborAreaIds: [1, 2] },
            },
          }),
        })
      )
    );

    expect(getText()).toBe('Attack: rolled 7 vs 3. Success. Territory 2 is yours, 4 dice.');
  });

  it('says what your failed attack cost the source', () => {
    store.setState(
      attackState({
        attacker: 0,
        defender: 1,
        success: false,
        atk: 3,
        def: 7,
        selectedFrom: 1,
        selectedTo: 2,
        // A lost attack leaves the source on one die.
        gameState: makeGameState({
          areas: {
            0: null,
            1: { owner: 0, dice: 1, neighborAreaIds: [2, 3] },
            2: { owner: 1, dice: 2, neighborAreaIds: [1, 3] },
            3: { owner: 0, dice: 1, neighborAreaIds: [1, 2] },
          },
        }),
      })
    );

    const { getText } = renderAnnouncer(store);
    expect(getText()).toBe('Attack: rolled 3 vs 7. Failed. Territory 1 is down to 1 die.');
  });

  /*
   * The mirror of the human's own attack, and the half of the item that no
   * other channel covers: the board redraws for a sighted player, while a
   * screen-reader player would learn which of their territories an AI had taken
   * only by arrowing over it later.
   */
  it('names the bot that takes one of your territories', () => {
    store.setState(
      attackState({
        attacker: 1,
        defender: 0,
        selectedFrom: 2,
        selectedTo: 3,
        gameState: makeGameState({
          areas: {
            0: null,
            1: { owner: 0, dice: 3, neighborAreaIds: [2, 3] },
            2: { owner: 1, dice: 1, neighborAreaIds: [1, 3] },
            3: { owner: 1, dice: 1, neighborAreaIds: [1, 2] },
          },
        }),
      })
    );

    const { getText } = renderAnnouncer(store);
    expect(getText()).toBe(
      'Blitz attacks your territory 3: rolled 7 vs 3. Success. Territory 3 lost.'
    );
  });

  it('says a territory of yours held when the bot loses the roll', () => {
    store.setState(
      attackState({
        attacker: 1,
        defender: 0,
        success: false,
        atk: 3,
        def: 7,
        selectedFrom: 2,
        selectedTo: 3,
        gameState: makeGameState(),
      })
    );

    const { getText } = renderAnnouncer(store);
    expect(getText()).toBe(
      'Blitz attacks your territory 3: rolled 3 vs 7. Failed. Territory 3 holds.'
    );
  });

  /*
   * The AI loop's own writes must not reach the turn effect. It sets
   * `selectedFrom` for the attack it animates and nulls it again when the dice
   * stop, and that second write is a render where the battle effect has nothing
   * to say (`battleResult` is null): if the turn effect ran on it, "<bot> is
   * thinking." would land on top of the line that had just said what the bot
   * did — every AI attack costing two announcements, the useful one wiped the
   * moment the animation ended. The two tests below drive the AI loop's real
   * sequence, seated and spectating.
   */
  it('keeps the battle line through the AI loop clearing its selection', () => {
    store.setState({
      screen: 'playing',
      awaitingInput: null,
      humanPlayerIndex: 0,
      playerNames: ['You', 'Blitz'],
      gameState: makeGameState({ currentPlayerIndex: 1 }),
    });

    const { getText } = renderAnnouncer(store);
    expect(getText()).toBe('Blitz is thinking.');

    // The AI loop's attack write: result, both selections and the post-attack board.
    act(() =>
      store.setState(
        attackState({
          attacker: 1,
          defender: 0,
          playerNames: ['You', 'Blitz'],
          selectedFrom: 2,
          selectedTo: 1,
          gameState: makeGameState({
            currentPlayerIndex: 1,
            areas: {
              0: null,
              1: { owner: 1, dice: 1, neighborAreaIds: [2, 3] },
              2: { owner: 1, dice: 1, neighborAreaIds: [1, 3] },
              3: { owner: 0, dice: 1, neighborAreaIds: [1, 2] },
            },
          }),
        })
      )
    );
    expect(getText()).toBe(
      'Blitz attacks your territory 1: rolled 7 vs 3. Success. Territory 1 lost.'
    );

    // ...and the clear it makes once the animation is over, verbatim.
    act(() =>
      store.setState({
        battleResult: null,
        animationPhase: 'idle',
        selectedFrom: null,
        selectedTo: null,
      })
    );
    expect(getText()).toBe(
      'Blitz attacks your territory 1: rolled 7 vs 3. Success. Territory 1 lost.'
    );
  });

  it('keeps the bare line through that clear in a spectated game', () => {
    store.setState({
      screen: 'playing',
      awaitingInput: null,
      humanPlayerIndex: null,
      playerNames: ['Conqueror', 'Blitz'],
      gameState: makeGameState({ currentPlayerIndex: 1 }),
    });

    const { getText } = renderAnnouncer(store);
    expect(getText()).toBe('');

    act(() =>
      store.setState(
        attackState({
          attacker: 1,
          defender: 0,
          humanPlayerIndex: null,
          playerNames: ['Conqueror', 'Blitz'],
          selectedFrom: 2,
          selectedTo: 1,
          gameState: makeGameState({ currentPlayerIndex: 1 }),
        })
      )
    );
    expect(getText()).toBe('Attack: rolled 7 vs 3. Success.');

    act(() =>
      store.setState({
        battleResult: null,
        animationPhase: 'idle',
        selectedFrom: null,
        selectedTo: null,
      })
    );
    expect(getText()).toBe('Attack: rolled 7 vs 3. Success.');
  });

  /*
   * Two bots trading territories is not the player's business and stays the
   * bare line — the seat check is what decides that, not "an AI attacked": here
   * the attacker is a bot and the defender is another bot.
   */
  it('leaves an attack between two bots as the bare line', () => {
    store.setState(
      attackState({
        attacker: 1,
        defender: 2,
        selectedFrom: 2,
        selectedTo: 3,
        gameState: makeGameState({
          areas: {
            0: null,
            1: { owner: 0, dice: 3, neighborAreaIds: [2, 3] },
            2: { owner: 1, dice: 1, neighborAreaIds: [1, 3] },
            3: { owner: 1, dice: 1, neighborAreaIds: [1, 2] },
          },
        }),
      })
    );

    const { getText } = renderAnnouncer(store);
    expect(getText()).toBe('Attack: rolled 7 vs 3. Success.');
  });

  /*
   * The rolls are the part that is always true. A result with no seats on it,
   * or ids pointing at no area, drops to the bare line rather than throwing —
   * the region is the last thing that should take a game down with it.
   */
  it('falls back to the bare line when the result carries no seats', () => {
    store.setState({
      screen: 'playing',
      awaitingInput: null,
      humanPlayerIndex: 0,
      playerNames: ['You', 'Blitz'],
      selectedFrom: 1,
      selectedTo: 2,
      gameState: makeGameState(),
      battleResult: {
        success: true,
        attackerRoll: { values: [3, 4], total: 7 },
        defenderRoll: { values: [2, 1], total: 3 },
      },
    });

    const { getText } = renderAnnouncer(store);
    expect(getText()).toBe('Attack: rolled 7 vs 3. Success.');
  });

  it('falls back to the bare line when the attacked territory is not on the board', () => {
    store.setState(
      attackState({
        attacker: 0,
        defender: 1,
        selectedFrom: null,
        selectedTo: 99,
        gameState: makeGameState(),
      })
    );

    const { getText } = renderAnnouncer(store);
    expect(getText()).toBe('Attack: rolled 7 vs 3. Success.');
  });

  /*
   * -------------------------------------------------------------------------
   * The two ends that name no winner (#211 item 13)
   * -------------------------------------------------------------------------
   *
   * Both reach the game-over screen with `winner === null`, where the branches
   * below would otherwise fall through to "<bot> is thinking." over a finished
   * game. The lines are the screen's own subtitles, spoken.
   */

  it('announces a mid-game elimination as the end of your game', () => {
    store.setState({
      screen: 'gameOver',
      awaitingInput: null,
      humanPlayerIndex: 0,
      humanEliminated: true,
      playerNames: ['You', 'Blitz'],
      gameState: makeGameState({ currentPlayerIndex: 1 }),
    });

    const { getText } = renderAnnouncer(store);
    expect(getText()).toBe('Game over. You were eliminated.');
  });

  it('announces a turn-cap draw', () => {
    store.setState({
      screen: 'gameOver',
      awaitingInput: null,
      humanPlayerIndex: 0,
      gameOverReason: 'turnLimit',
      playerNames: ['You', 'Blitz'],
      gameState: makeGameState({ currentPlayerIndex: 1 }),
    });

    const { getText } = renderAnnouncer(store);
    expect(getText()).toBe('Game over. Draw: turn limit reached.');
  });

  /*
   * And the draw sits ABOVE the seatless guard, like the winner line: a turn-cap
   * draw is one of the ways a spectated AI-vs-AI game ends, and a watcher who
   * hears nothing is left with a board that simply stopped moving.
   */
  it('announces the draw of a spectated game too', () => {
    store.setState({
      screen: 'gameOver',
      awaitingInput: null,
      humanPlayerIndex: null,
      gameOverReason: 'turnLimit',
      playerNames: ['Conqueror', 'Blitz'],
      gameState: makeGameState({ currentPlayerIndex: 1 }),
    });

    const { getText } = renderAnnouncer(store);
    expect(getText()).toBe('Game over. Draw: turn limit reached.');
  });

  /*
   * The last resort under `winner === null`: an end with neither of the two
   * reasons above on it is still an end, and has to be said to be one. Nothing
   * reaches it today — every live area has an owner, so a game always ends with
   * someone standing — but the engine's TurnManager does admit
   * `{ over: true, winner: null }`, and without this the branches below narrate
   * a finished game as "<bot> is thinking."
   */
  it('says at least that the game is over when nothing names the end', () => {
    store.setState({
      screen: 'gameOver',
      awaitingInput: null,
      humanPlayerIndex: 0,
      humanEliminated: false,
      gameOverReason: null,
      playerNames: ['You', 'Blitz'],
      gameState: makeGameState({ currentPlayerIndex: 1 }),
    });

    const { getText } = renderAnnouncer(store);
    expect(getText()).toBe('Game over.');
  });

  /*
   * The hoist's contract at the hook level: playing → gameOver is the
   * transition that used to remount the region (App keyed the screen boundary),
   * and it is the one the guard above must not silence. Same store, same node,
   * text replaced.
   */
  it('replaces the turn line with the game-over line on the same region', () => {
    store.setState({
      screen: 'playing',
      awaitingInput: 'selectFrom',
      humanPlayerIndex: 0,
      playerNames: ['You', 'Blitz'],
      gameState: makeGameState(),
    });

    const { getText, getEl } = renderAnnouncer(store);
    const region = getEl();
    expect(getText()).toContain('Your turn');

    act(() =>
      store.setState({
        screen: 'gameOver',
        awaitingInput: null,
        gameState: makeGameState({ winner: 0 }),
      })
    );

    expect(getEl()).toBe(region);
    expect(region.isConnected).toBe(true);
    expect(getText()).toBe('Game over. You win!');
  });
});
