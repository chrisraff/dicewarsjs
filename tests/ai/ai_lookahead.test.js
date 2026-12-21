import { ai_lookahead, evaluateLookaheadTurn } from '../../src/ai/ai_lookahead.js';
import { createGameMock, decision } from '../mocks/gameMock.js';

it('plays the searched continuation even when the one-ply choice differs', () => {
  // Either capture wins a one-die territory. Only 1→3 opens the elimination at 4.
  const game = createGameMock({ owners: [1, 2, 2, 3], dice: [6, 1, 1, 1], paths: [[2, 1, 3, 4]] });
  const result = evaluateLookaheadTurn(game);
  expect(result.bestMove).toEqual({ from: 1, to: 3 });
  expect(result.bestScore).toBeGreaterThan(result.threshold);
  expect(result.chosenMove).toEqual(result.bestMove);
  expect([game.area_from, game.area_to]).toEqual([0, 0]);
  expect(decision(game, ai_lookahead)).toEqual([1, 3]);
});

it('uses the lower source id to break an elimination tie', () => {
  const game = createGameMock({
    owners: [1, 1, 3, 2, 2],
    dice: [8, 8, 1, 2, 2],
    paths: [
      [1, 3, 2],
      [4, 5],
    ],
  });
  expect(decision(game, ai_lookahead)).toEqual([1, 3]);
});

it('targets a dominant high-index opponent even on an underprovisioned view', () => {
  const game = createGameMock({
    owners: [1, 2, 8, 8, 8, 2],
    dice: [6, 1, 1, 8, 8, 1],
    paths: [
      [2, 1, 3],
      [4, 5],
    ],
  });
  game.player.length = 8;
  expect(decision(game, ai_lookahead)).toEqual([1, 3]);
});

it('returns no move after elimination', () => {
  const game = createGameMock({ owners: [2, 3], dice: [3, 2], paths: [[1, 2]] });
  expect(evaluateLookaheadTurn(game)).toMatchObject({
    bestMove: null,
    bestScore: -Infinity,
    chosenMove: null,
    pressToClose: false,
  });
});

it('requires the highest gain in a balanced game and the lowest when winning', () => {
  const threshold = dice =>
    evaluateLookaheadTurn(createGameMock({ owners: [1, 1, 2, 2, 3, 3], dice })).threshold;
  const winning = threshold([8, 8, 2, 2, 2, 2]);
  const balanced = threshold([3, 3, 5, 4, 3, 2]);
  const weak = threshold([1, 1, 8, 8, 8, 8]);
  expect(winning).toBeLessThan(weak);
  expect(weak).toBeLessThan(balanced);
});

it('penalizes a low-odds 2v8 enough to stop', () => {
  const game = createGameMock({
    owners: [1, 1, 2, 2],
    dice: [2, 3, 8, 5],
    paths: [[2, 1, 3, 4]],
  });
  const result = evaluateLookaheadTurn(game);
  expect(result.bestMove).toEqual({ from: 1, to: 3 });
  expect(result.bestScore).toBeLessThan(-1.5);
  expect(result.chosenMove).toBeNull();
});

describe('closing a maxed frontier (#115, #132)', () => {
  // One chain, with the attack from territory 1 into the first opposing stack.
  function frontier(mine, rivals) {
    const owners = [...mine.map(() => 1), ...rivals];
    const dice = [...mine, ...rivals.map(() => 8)];
    const paths = [
      [...mine.map((_, i) => mine.length - i), ...rivals.map((_, i) => mine.length + i + 1)],
    ];
    const game = createGameMock({ owners, dice, paths });
    const result = evaluateLookaheadTurn(game);
    expect(result.bestMove).toEqual({ from: 1, to: mine.length + 1 });
    expect(result.bestScore).toBeLessThan(result.threshold);
    expect(decision(game, ai_lookahead)).toEqual(result.chosenMove ? [1, mine.length + 1] : null);
    return result;
  }

  it('accepts exactly 40% in a narrow field, but requires more in a crowd', () => {
    const narrow = frontier([8, 7, 1], [2, 2, 3]);
    expect(narrow.pressToClose).toBe(true);
    expect(narrow.chosenMove).toEqual(narrow.bestMove);

    const wide = frontier([8, 8, 8, 8], [2, 2, 3, 4, 4]);
    expect(wide.pressToClose).toBe(true);
    expect(wide.chosenMove).toEqual(wide.bestMove);

    const atFloor = frontier([8, 8, 8, 8], [2, 2, 3, 4, 4, 4]);
    expect(atFloor.pressToClose).toBe(false);
    expect(atFloor.chosenMove).toBeNull();
  });

  it('waits without a territory lead or with too few dice', () => {
    const tied = frontier([8, 8, 8], [2, 2, 2, 3]);
    const behind = frontier([8, 1, 1, 1, 1], [2, 2, 3]);
    for (const result of [tied, behind]) {
      expect(result.bestScore).toBeGreaterThan(-2.5);
      expect(result.pressToClose).toBe(false);
      expect(result.chosenMove).toBeNull();
    }
  });

  it.each([4, 6])('declines a %iv8 below the override floor even with a clear lead', dice => {
    const result = frontier([dice, 8, 8, 8], [2, 2, 3]);
    expect(result.pressToClose).toBe(true);
    expect(result.bestScore).toBeLessThan(-2.5);
    expect(result.chosenMove).toBeNull();
  });
});
