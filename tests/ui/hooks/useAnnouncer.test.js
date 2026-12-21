// @vitest-environment jsdom
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { ScreenReaderAnnouncer } from '../../../src/ui/ScreenReaderAnnouncer.jsx';
import { createGameStore } from '../../../src/store/GameStore.js';
import { makeGameState, uiHost } from '../fixtures.js';

const host = uiHost();
const region = () => host.querySelector('[role="status"]');
const line = () => region().textContent;
const players = ['You', 'Blitz', 'Conqueror'];
const duplicates = ['You', 'Balanced AI', 'Balanced AI'];
const yourTurn = 'Your turn. You have 2 territories. Select a territory to attack from.';
const noMoves = 'No attacks available. Press E to end your turn and reinforce.';
const chooseTarget =
  'Select a neighboring enemy to preview an attack. Use the arrow keys or Tab to move.';
const bare = 'Attack: rolled 7 vs 3. Success.';

function mount(overrides = {}) {
  const store = createGameStore({
    screen: 'playing',
    gameState: makeGameState(),
    playerNames: players,
    ...overrides,
  });
  act(() => render(h(ScreenReaderAnnouncer, { store }), host));
  // All patches in one call land in one render, as in the controller's AI loop.
  return (...patches) =>
    act(() => {
      for (const patch of patches) store.setState(patch);
    });
}

it('keeps an atomic live region and clears it between identical game-over lines', () => {
  const update = mount({ gameState: null });
  expect(region().getAttribute('aria-live')).toBe('polite');
  expect(region().getAttribute('aria-atomic')).toBe('true');
  expect(line()).toBe('');
  update({ gameState: makeGameState(), awaitingInput: 'selectFrom' });
  expect(line()).toBe(yourTurn);
  update({ noValidMoves: true });
  expect(line()).toBe(`Your turn. You have 2 territories. ${noMoves}`);
  update({ battleResult: result() });
  expect(line()).toBe(bare);
  // Changing screens with the same result must never re-announce the battle.
  const won = { screen: 'gameOver', gameState: makeGameState({ winner: 0 }) };
  update(won);
  expect(line()).toBe('Game over. You win!');
  update({ screen: 'title', gameState: null, battleResult: result() });
  expect(line()).toBe('');
  update({ ...won, gameState: makeGameState({ winner: 0 }), battleResult: null });
  expect(line()).toBe('Game over. You win!');
});

it('tracks the source when re-selected and omits an unresolved source', () => {
  const gameState = makeGameState();
  gameState.areas[3].dice = 2;
  const update = mount({ gameState, awaitingInput: 'selectTo' });
  expect(line()).toBe(chooseTarget);
  update({ selectedFrom: 1 });
  expect(line()).toBe(`Territory 1 selected, 3 dice. ${chooseTarget}`);
  update({ selectedFrom: 3 });
  expect(line()).toBe(`Territory 3 selected, 2 dice. ${chooseTarget}`);
  update({ selectedFrom: 99 });
  expect(line()).toBe(chooseTarget);
});

it('describes preview odds, the roll preference, group inspection and retargeting', () => {
  const preview = {
    from: 1,
    to: 2,
    attackerDice: 3,
    defenderDice: 2,
    probability: 0.776,
    currentReinforcements: 2,
    projectedReinforcements: 3,
  };
  const update = mount({
    awaitingInput: 'selectTo',
    selectedFrom: 1,
    selectedTo: 2,
    attackPreview: preview,
  });
  const first = line();
  expect(first).toBe(
    'Preview. Territory 1 with 3 dice against territory 2 with 2 dice. Your chance to win is 78%. On a win, reinforcements rise from 2 to 3 dice. Select this target again to attack, or press Tab to reach Roll dice.'
  );
  update({ supplyGroup: { ids: [1, 3] } });
  expect(line()).toBe(
    'Largest connected group. 2 territories would earn 2 dice at turn end. Press Escape to return to play.'
  );
  update({ supplyGroup: { ids: [1] } });
  expect(line()).toContain('1 territory would earn 1 die');
  update({ supplyGroup: null });
  expect(line()).toBe(first);
  update({ preferences: { rollOnReselect: 'off' } });
  expect(line()).toContain('Choose another target or press Tab to reach Roll dice.');
  update({
    selectedTo: 4,
    attackPreview: {
      ...preview,
      to: 4,
      defenderDice: 1,
      probability: 0.999,
      projectedReinforcements: 2,
    },
  });
  expect(line()).toBe(
    'Preview. Territory 1 with 3 dice against territory 4 with 1 die. Your chance to win is over 99%. On a win, reinforcements stay at 2 dice. Choose another target or press Tab to reach Roll dice.'
  );
  update({ attackPreview: { ...preview, probability: 0.001 } });
  expect(line()).toContain('Your chance to win is less than 1%');
  update({ attackPreview: null, selectedTo: null });
  expect(line()).toBe(`Territory 1 selected, 3 dice. ${chooseTarget}`);
});

it('identifies shuffled and repeated bot seats only during play, and clears on spectate', () => {
  const update = mount({ screen: 'mapPreview', gameState: makeGameState({ turnOrder: [1, 0] }) });
  expect(line()).toBe('');
  update({ screen: 'playing' });
  expect(line()).toBe('Blitz is thinking.');
  update({ playerNames: duplicates });
  expect(line()).toBe('Balanced AI, player 2, is thinking.');
  update({ playerNames: [] });
  expect(line()).toBe('Player 2 is thinking.');
  update({ humanPlayerIndex: null });
  expect(line()).toBe('');
});

it.each([
  [1, {}, 'Blitz wins!'],
  [1, { humanPlayerIndex: null }, 'Blitz wins!'],
  [2, { playerNames: duplicates }, 'Balanced AI, player 3, wins!'],
  [null, { humanEliminated: true }, 'You were eliminated.'],
  [null, { gameOverReason: 'turnLimit' }, 'Draw: turn limit reached.'],
  [null, { gameOverReason: 'turnLimit', humanPlayerIndex: null }, 'Draw: turn limit reached.'],
  [null, {}, ''],
])('announces game over with winner %s and %j', (winner, options, ending) => {
  mount({
    screen: 'gameOver',
    gameState: makeGameState({ currentPlayerIndex: 1, winner }),
    ...options,
  });
  expect(line()).toBe(`Game over. ${ending}`.trim());
});

function result(attacker, defender, atk = 7, def = 3) {
  return {
    attacker,
    defender,
    success: atk > def,
    attackerRoll: { total: atk },
    defenderRoll: { total: def },
  };
}
const settle = { battleResult: null, animationPhase: 'idle', selectedFrom: null, selectedTo: null };

it.each([true, false])(
  'waits for the settled board to announce a capture (no moves %s)',
  noValidMoves => {
    const update = mount({ awaitingInput: 'selectFrom' });
    const gameState = makeGameState();
    gameState.areas[2] = { ...gameState.areas[2], owner: 0, dice: 4 };
    update({
      gameState,
      awaitingInput: null,
      battleResult: result(0, 1),
      selectedFrom: 1,
      selectedTo: 2,
      animationPhase: 'battle',
    });
    expect(line()).toBe('Rolling dice.');
    update(settle, { awaitingInput: 'selectFrom', noValidMoves });
    const prompt = noValidMoves ? noMoves : 'Choose another stack or press E to end your turn.';
    expect(line()).toBe(`${bare} Territory 2 is yours, 4 dice. ${prompt}`);
  }
);

it('reports a human loss using the remaining dice on the source', () => {
  const gameState = makeGameState();
  gameState.areas[1].dice = 1;
  mount({ gameState, selectedFrom: 1, selectedTo: 2, battleResult: result(0, 1, 3, 7) });
  expect(line()).toBe('Attack: rolled 3 vs 7. Failed. Territory 1 is down to 1 die.');
});

it.each([
  [result(1, 2), 3],
  [result(), 2],
  [result(0, 1), 99],
])('leaves the rolls bare for unrelated or incomplete attacks %j', (battleResult, selectedTo) => {
  mount({ selectedFrom: 1, selectedTo, battleResult });
  expect(line()).toBe(bare);
});

it.each([
  [0, 'Blitz attacks your territory 1: rolled 7 vs 3. Success. Territory 1 lost.'],
  [null, bare],
])(
  'keeps the immediate battle line after clearing the AI selection (human %s)',
  (humanPlayerIndex, expected) => {
    const update = mount({ humanPlayerIndex, gameState: botTurn() });
    const board = botTurn();
    board.areas[1].owner = 1;
    update({ gameState: board, selectedFrom: 2, selectedTo: 1, battleResult: result(1, 0) });
    expect(line()).toBe(expected);
    update(settle);
    expect(line()).toBe(expected);
  }
);

const botTurn = () => makeGameState({ currentPlayerIndex: 1, turnOrder: [0, 1, 2] });

// Engine actions append to history and reuse earlier entries by reference.
function played(board, currentPlayerIndex = board.currentPlayerIndex) {
  const type = currentPlayerIndex === board.currentPlayerIndex ? 'ATTACK' : 'END_TURN';
  return { ...board, currentPlayerIndex, history: [...board.history, { type }] };
}

function botRoll(gameState, selectedTo, atk, def) {
  return {
    gameState,
    selectedFrom: 2,
    selectedTo,
    animationPhase: 'battle',
    battleResult: result(1, 0, atk, def),
  };
}

it('speaks every bot roll when a new roll or the next turn shares the settle render', () => {
  const start = botTurn();
  const update = mount({ gameState: start });
  expect(line()).toBe('Blitz is thinking.');
  const first = played(start);
  update(botRoll(first, 1, 3, 7));
  expect(line()).toBe('Rolling dice.');
  const second = played(first);
  update(settle, botRoll(second, 3, 9, 2));
  expect(line()).toBe('Blitz attacks your territory 1: rolled 3 vs 7. Failed. Territory 1 holds.');
  const third = played(second);
  update(settle, botRoll(third, 1, 8, 4));
  expect(line()).toBe('Blitz attacks your territory 3: rolled 9 vs 2. Success. Territory 3 lost.');
  update(settle, { gameState: played(third, 2) });
  expect(line()).toBe(
    'Blitz attacks your territory 1: rolled 8 vs 4. Success. Territory 1 lost. Conqueror is thinking.'
  );
});

it('speaks a final roll first, then the prompt when human input is armed', () => {
  const board = played(botTurn());
  const update = mount(botRoll(board, 3, 9, 2));
  update(settle, { gameState: played(board, 0) });
  expect(line()).toBe('Blitz attacks your territory 3: rolled 9 vs 2. Success. Territory 3 lost.');
  update({ awaitingInput: 'selectFrom' });
  expect(line()).toBe(yourTurn);
});

it('speaks an elimination alongside the game-over announcement', () => {
  const update = mount(botRoll(played(botTurn()), 3, 9, 2));
  update(settle, { screen: 'gameOver', humanEliminated: true });
  expect(line()).toBe(
    'Blitz attacks your territory 3: rolled 9 vs 2. Success. Territory 3 lost. Game over. You were eliminated.'
  );
});

it('makes identical spectated rolls produce distinct live-region text', () => {
  const first = played(botTurn());
  const update = mount({ ...botRoll(first, 1), humanPlayerIndex: null });
  const second = played(first);
  update(settle, botRoll(second, 1));
  expect(line()).toBe(bare);
  update(settle, botRoll(played(second), 1));
  expect(line()).not.toBe(bare);
  expect(line().trim()).toBe(bare);
  update(settle);
  expect(line()).toBe(bare);
});

it('discards pending results across games, even with equal histories', () => {
  const old = played(botTurn());
  const update = mount(botRoll(old, 1));
  const replacement = played(botTurn());
  expect(replacement.history).toEqual(old.history);
  update(settle, botRoll(replacement, 3, 9, 2));
  expect(line()).toBe('Rolling dice.');
  update(settle, { gameState: played(replacement, 0) });
  expect(line()).toBe('Blitz attacks your territory 3: rolled 9 vs 2. Success. Territory 3 lost.');
  update(botRoll(botTurn(), 1));
  update(settle, { gameState: makeGameState(), awaitingInput: 'selectFrom' });
  expect(line()).toBe(yourTurn);
});
