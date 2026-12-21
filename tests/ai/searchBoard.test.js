import { createGame, createLegacyGameView, getValidMoves } from '../../src/engine/index.js';
import { ai_strategist } from '../../src/ai/ai_strategist.js';
import { ai_expectimax } from '../../src/ai/ai_expectimax.js';
import { ai_lookahead } from '../../src/ai/ai_lookahead.js';
import { findLargestConnectedGroup } from '../../src/engine/TurnManager.js';
import { attacks, census, searchBoard, captureIncome } from '../../src/ai/searchBoard.js';
import { winProbability } from '../../src/ai/diceOdds.js';
import { createGameMock, decision } from '../mocks/gameMock.js';

it('matches the engine’s legal attacks and income across seeded maps', () => {
  const edge = ({ from, to }) => `${from}->${to}`;
  for (let seed = 1; seed <= 18; seed++) {
    const state = createGame({ seed, playerCount: 2 + (seed % 9) });
    const board = searchBoard(createLegacyGameView(state));
    const moves = attacks(board, board.initial);
    expect(moves.map(edge).sort()).toEqual(getValidMoves(state).map(edge).sort());
    const stats = census(board, board.initial);
    const { largest } = stats;
    const { incomeGain, incomeLoss } = captureIncome(board, stats);
    // The rules are an independent oracle. Test each possible capture including
    // bridges, ties between largest groups and multiple edges to the same group.
    const { me } = board;
    for (const id of board.ids) {
      const owner = board.initial.owner[id];
      const flipped = state.areas.slice();
      flipped[id] = { ...flipped[id], owner: owner === me ? -1 : me };
      const loss = largest[owner] - findLargestConnectedGroup(flipped, owner);
      const gain = owner === me ? 0 : findLargestConnectedGroup(flipped, me) - largest[me];
      expect([incomeLoss(id), incomeGain(id)]).toEqual([loss, gain]);
    }
    expect(largest.slice(0, state.players.length)).toEqual(state.players.map(p => p.largestGroup));
  }
});

it('counts a joined group once and accounts for a second surviving group when a bridge falls', () => {
  // 1—2—3 belongs to the enemy. 4—5 and 6—7 belong to us, and 8—9 is a second enemy group.
  const neighbors = [[], [2], [1, 3, 4, 5, 6], [2], [2, 5], [2, 4], [2, 7], [6], [9], [8]];
  const owner = [-1, 1, 1, 1, 0, 0, 0, 0, 1, 1];
  const board = {
    ids: [1, 2, 3, 4, 5, 6, 7, 8, 9],
    neighbors,
    me: 0,
    playerSlots: 2,
    initial: { owner, dice: owner.map(() => 1) },
  };
  const { incomeGain, incomeLoss } = captureIncome(board);
  expect(incomeGain(2)).toBe(3);
  expect(incomeLoss(2)).toBe(1);
  expect(incomeLoss(9)).toBe(0);
  expect(incomeLoss(4)).toBe(0);
  expect(incomeGain(8)).toBe(0);
  expect(incomeGain(2)).toBe(3);
});

it('uses exact battle odds with ties awarded to the defender', () => {
  expect(winProbability(0, 3)).toBe(0);
  expect(winProbability(3, 0)).toBe(0);
  expect(winProbability(1, 1)).toBeCloseTo(15 / 36, 12);
  expect(winProbability(2, 1)).toBeCloseTo(181 / 216, 12);
  expect(winProbability(8, 1)).toBeCloseTo(1, 12);
  for (let d = 1; d <= 8; d++) {
    expect(winProbability(d, d)).toBeLessThan(0.5);
    for (let a = 2; a <= 8; a++) {
      expect(winProbability(a, d)).toBeGreaterThanOrEqual(winProbability(a - 1, d));
    }
  }
});

for (const [name, bot] of Object.entries({ ai_strategist, ai_lookahead, ai_expectimax })) {
  it(`${name} prefers the bridge that merges two friendly groups`, () => {
    const game = createGameMock({
      owners: [1, 1, 2, 2],
      dice: [4, 1, 1, 1],
      paths: [[3, 1, 4, 2]],
    });
    expect(decision(game, bot)).toEqual([1, 4]);
  });

  it(`${name} prefers an elimination over an equivalent capture`, () => {
    const game = createGameMock({
      owners: [1, 3, 2, 3, 4],
      dice: [8, 2, 2, 1, 1],
      paths: [
        [2, 1, 3],
        [4, 5],
      ],
    });
    expect(decision(game, bot)).toEqual([1, 3]);
  });
}
