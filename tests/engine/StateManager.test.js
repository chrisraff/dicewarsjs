import {
  applyAction,
  createGame,
  createInitialState,
  createRng,
  deserializeState,
  distributeReinforcements,
  findLargestConnectedGroup,
  getValidMoves,
  isValidAttack,
  serializeState,
} from '../../src/engine/index.js';

const END = { type: 'END_TURN' };
const attack = (from, to) => ({ type: 'ATTACK', from, to });

// Two disconnected friendly stacks separated by the defender's last territory.
function bridge(dice = [8, 1, 1], handicap = null) {
  const areas = [[], [2], [1, 3], [2]].map((neighborAreaIds, id) => ({
    id,
    size: id === 0 ? 0 : 1,
    owner: [-1, 0, 1, 0][id],
    dice: dice[id - 1] ?? 0,
    cells: [id],
    centerCell: id,
    neighborAreaIds,
  }));
  return createInitialState({ playerCount: 2, handicap }, { areas }, [0, 1], 42);
}

it('starts with the correct seat, clocks, territory counts and income', () => {
  const state = bridge();
  expect(state).toMatchObject({
    phase: 'playing',
    winner: null,
    history: [],
    currentPlayerIndex: 0,
    turnNumber: 0,
    turnsTaken: 0,
    players: [
      { territoryCount: 2, diceCount: 9, largestGroup: 1, stock: 0, eliminated: false },
      { territoryCount: 1, diceCount: 1, largestGroup: 1, stock: 0, eliminated: false },
    ],
  });
  expect(getValidMoves(state)).toEqual([{ from: 1, to: 2, attackerDice: 8, defenderDice: 1 }]);
  expect(getValidMoves(bridge([1, 1, 1]))).toEqual([]);
});

it.each([
  [0, 2, /Invalid attacking/],
  [99, 2, /Invalid attacking/],
  ['1', 2, /Invalid attacking/],
  [1, 0, /Invalid defending/],
  [1, 99, /Invalid defending/],
  [1, 2.5, /Invalid defending/],
  [2, 1, /not owned/],
  [1, 3, /own territory/],
  [3, 2, /needs > 1 dice/],
])('rejects invalid attacks from %s to %s at both entry points', (from, to, reason) => {
  const state = bridge();
  expect(isValidAttack(state, from, to)).toBe(false);
  expect(() => applyAction(state, attack(from, to))).toThrow(reason);
});

it('rejects a nonadjacent enemy and an unknown action', () => {
  const state = bridge();
  state.areas[1].neighborAreaIds = [];
  expect(() => applyAction(state, attack(1, 2))).toThrow(/not adjacent/);
  expect(() => applyAction(state, { type: 'INVALID' })).toThrow(/Unknown action type/);
});

it('validates individual moves exactly like enumeration for every seat and pair of IDs', () => {
  let state = createGame({ seed: 42 });
  for (let i = 0; i < state.turnOrder.length; i++) {
    const moves = [];
    for (let from = 0; from < state.areas.length; from++) {
      for (let to = 0; to < state.areas.length; to++) {
        if (isValidAttack(state, from, to)) moves.push([from, to]);
      }
    }
    expect(moves.sort()).toEqual(
      getValidMoves(state)
        .map(m => [m.from, m.to])
        .sort()
    );
    state = applyAction(state, END);
  }
});

it('connects the new group, eliminates the last opponent and rejects further actions', () => {
  const state = bridge();
  const after = applyAction(state, attack(1, 2));
  expect(after).toMatchObject({
    phase: 'gameOver',
    winner: 0,
    turnsTaken: 0,
    history: [{ type: 'ATTACK', result: { success: true } }],
    players: [
      { territoryCount: 3, largestGroup: 3, diceCount: 9 },
      { territoryCount: 0, largestGroup: 0, diceCount: 0, eliminated: true },
    ],
  });
  expect(after.areas[1].dice).toBe(1);
  expect(after.areas[2]).toMatchObject({ owner: 0, dice: 7 });
  expect(() => applyAction(after, END)).toThrow(/finished game/);
  expect(state).toEqual(bridge());
});

it('a lost attack leaves the target and both incomes intact', () => {
  const state = bridge([2, 8, 1]);
  const after = applyAction(state, attack(1, 2));
  expect(after.history[0].result.success).toBe(false);
  expect(after.areas[1].dice).toBe(1);
  expect(after.areas[2]).toEqual(state.areas[2]);
  expect(after.players[0]).toEqual({ ...state.players[0], diceCount: 2 });
  expect(after.players[1]).toEqual(state.players[1]);
  expect(after.phase).toBe('playing');
});

it('places the same dice as a fresh income calculation and counts turns separately from rounds', () => {
  let state = createGame({ seed: 42 });
  const initial = structuredClone(state);
  for (const [index, seat] of state.turnOrder.entries()) {
    const rng = createRng(state.rngState);
    const expected = distributeReinforcements(state, seat, rng);
    const after = applyAction(state, END);
    expect(after.rngState).toBe(rng.state());
    expect(after.areas).toEqual(expected.areas);
    expect(after.players[seat].stock).toBe(expected.playerStock);
    expect(after.players[seat].diceCount).toBe(
      state.players[seat].diceCount + state.players[seat].largestGroup
    );
    expect(after.turnsTaken).toBe(index + 1);
    expect(after.currentPlayerIndex).toBe((index + 1) % state.turnOrder.length);
    expect(after.turnNumber).toBe(Number(after.currentPlayerIndex === 0));
    expect(after.history.at(-1)).toEqual(END);
    if (index === 0) expect(state).toEqual(initial);
    state = after;
  }
});

it.each([1, 2])(
  'grants level %i luck to exactly the configured seat on offense and defense',
  level => {
    const seats = new Set();
    let state = createGame({
      seed: 4242,
      playerCount: 4,
      maxAreas: 24,
      handicap: { playerId: 1, level },
    });
    for (let i = 0; i < 400 && state.phase !== 'gameOver'; i++) {
      const moves = getValidMoves(state);
      if (!moves.length) {
        state = applyAction(state, END);
        continue;
      }
      const { from, to } = moves[i % moves.length];
      const offense = state.areas[from];
      const defense = state.areas[to];
      const before = state;
      state = applyAction(state, attack(from, to));
      expect(state.turnsTaken).toBe(before.turnsTaken);
      const { attackerRoll, defenderRoll } = state.history.at(-1).result;
      expect(attackerRoll.values).toHaveLength(offense.dice);
      expect(defenderRoll.values).toHaveLength(defense.dice);
      expect(attackerRoll.dropped).toHaveLength(offense.owner === 1 ? level : 0);
      expect(defenderRoll.dropped).toHaveLength(defense.owner === 1 ? level : 0);
      seats.add(offense.owner === 1 ? 'attacking' : defense.owner === 1 ? 'defending' : 'absent');
    }
    expect(seats).toEqual(new Set(['attacking', 'defending', 'absent']));
    if (level === 1) {
      expect(state.phase).toBe('gameOver');
      expect(state.players[1].eliminated).toBe(true);
    }
  }
);

it.each([1, 7, 42, 100, 2024])(
  'player totals and income agree with the board after every action (seed %i)',
  seed => {
    let state = createGame({
      seed,
      mapWidth: 20,
      mapHeight: 22,
      maxAreas: 24,
      playerCount: 4,
      recordHistory: false,
    });
    let captures = 0;
    let losses = 0;
    for (let i = 1; i <= 6000 && state.phase !== 'gameOver'; i++) {
      const moves = getValidMoves(state);
      if (moves.length) {
        const { from, to } = moves[i % moves.length];
        const defender = state.areas[to].owner;
        state = applyAction(state, attack(from, to));
        if (state.areas[to].owner === defender) losses++;
        else captures++;
      } else {
        state = applyAction(state, END);
      }
      for (const p of state.players) {
        const owned = state.areas.filter(a => a.size && a.owner === p.id);
        expect(p.territoryCount).toBe(owned.length);
        expect(p.diceCount).toBe(owned.reduce((sum, a) => sum + a.dice, 0));
        expect(p.largestGroup).toBe(findLargestConnectedGroup(state.areas, p.id));
        expect(p.eliminated).toBe(!owned.length);
      }
    }
    expect(captures).toBeGreaterThan(0);
    expect(losses).toBeGreaterThan(0);
    expect(state.players.some(p => p.eliminated)).toBe(true);
  }
);

describe('state persistence', () => {
  it('rebuilds the grid and resumes with the same moves, rolls and action history', () => {
    const game = createGame({ seed: 42 });
    const { from, to } = getValidMoves(game)[0];
    const state = applyAction(applyAction(game, attack(from, to)), END);
    const data = serializeState(state);
    const restored = deserializeState(data);
    expect(Object.isFrozen(restored)).toBe(true);
    expect(restored).toEqual(state);
    expect(getValidMoves(restored)).toEqual(getValidMoves(state));
    expect(applyAction(restored, END)).toEqual(applyAction(state, END));
    delete data.turnsTaken;
    expect(deserializeState(data).turnsTaken).toBe(0);
  });

  it('rejects malformed payloads', () => {
    const data = serializeState(createGame({ seed: 42 }));
    expect(() => deserializeState(null)).toThrow(TypeError);
    expect(() => deserializeState({ ...data, grid: {} })).toThrow(/grid must have numeric/);
    delete data.config;
    expect(() => deserializeState(data)).toThrow(/missing required field.*config/);
  });
});
