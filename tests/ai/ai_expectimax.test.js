import { ai_expectimax, makeExpectimax } from '../../src/ai/ai_expectimax.js';
import { createGameMock, decision } from '../mocks/gameMock.js';

const choose = (board, params) => decision(createGameMock(board), makeExpectimax(params));
const balanced = {
  owners: [1, 1, 2, 2, 2, 3, 3],
  dice: [4, 2, 1, 4, 3, 4, 3],
  paths: [
    [1, 3, 4, 5],
    [2, 6, 7],
  ],
};
const dominant = {
  owners: [1, 1, 1, 2, 2, 3, 3, 2],
  dice: [3, 8, 8, 3, 2, 2, 1, 1],
  paths: [[1, 4, 5, 6, 7]],
};
const weak = {
  owners: [1, 1, 2, 2, 2, 2, 3, 3, 3],
  dice: [4, 1, 1, 8, 6, 8, 8, 6, 8],
  paths: [
    [1, 3, 4, 5, 6],
    [2, 7, 8, 9],
  ],
};
const closeout = {
  owners: [1, 1, 1, 2, 2, 3],
  dice: Array(6).fill(8),
  paths: [
    [1, 2, 3, 4, 5, 6],
    [3, 5],
  ],
};

it('plans a two-attack combo instead of taking the immediate elimination', () => {
  const board = {
    owners: [1, 1, 2, 3, 2],
    dice: [3, 2, 2, 1, 8],
    paths: [[5, 3, 1, 2, 4]],
  };
  const config = { attackThreshold: 0.05, lowOddsPenalty: 0 };
  expect(choose(board, { ...config, searchDepth: 1 })).toEqual([2, 4]);
  expect(choose(board, { ...config, searchDepth: 2 })).toEqual([1, 3]);
  expect(decision(createGameMock(board), ai_expectimax)).toEqual([1, 3]);
});

it('prefers the capture that leaves a safer border', () => {
  const board = {
    owners: [1, 2, 2, 3, 3],
    dice: [2, 1, 1, 8, 2],
    paths: [[4, 2, 1, 3, 5]],
  };
  expect(choose(board, { attackThreshold: 0.05 })).toEqual([1, 3]);
});

it('rejects unknown keys and non-finite weights', () => {
  expect(() => makeExpectimax({ attackThreshhold: 0.5 })).toThrow(/unknown param/);
  expect(() => makeExpectimax({ threat: NaN })).toThrow(/finite number/);
});

const wait = { baseThreshold: 50, pressThreshold: 50, weakThreshold: 50, closeoutThreshold: 50 };
it.each([
  ['baseThreshold', balanced, 0.5, 2, [1, 3]],
  ['pressThreshold', dominant, -2, 2, [1, 4]],
  ['weakThreshold', weak, 0.3, 1.2, [1, 3]],
  ['closeoutThreshold', closeout, -8, 50, [3, 4]],
])('uses %s to decide between attacking and stopping', (key, board, low, high, move) => {
  const params = key === 'pressThreshold' ? { ...wait, lowOddsPenalty: 0 } : wait;
  expect(choose(board, { ...params, [key]: low })).toEqual(move);
  expect(choose(board, { ...params, [key]: high })).toBeNull();
});

it('uses a fixed threshold when supplied and resumes adaptive play on null', () => {
  expect(choose(dominant, { attackThreshold: 50 })).toBeNull();
  expect(choose(dominant, { attackThreshold: -50 })).toEqual([1, 4]);
  expect(choose(closeout, { attackThreshold: null })).toEqual([3, 4]);
});

it('only lowers the weak-player threshold in a crowd', () => {
  const params = { ...wait, weakThreshold: 0.3, lowOddsPenalty: 0 };
  const losing = owners => choose({ owners, dice: [4, 1, 8, 8, 8, 8], paths: [[1, 2]] }, params);
  expect(losing([1, 2, 2, 2, 2, 2])).toBeNull();
  expect(losing([1, 2, 2, 2, 3, 3])).toEqual([1, 2]);
});

it('requires strictly more than the configured share to press in a crowd', () => {
  const half = { owners: [1, 2, 2, 3], dice: [4, 1, 1, 2], paths: [[1, 2]] };
  const params = { ...wait, pressThreshold: -50 };
  expect(choose(half, { ...params, pressDiceShare: 0.5 })).toBeNull();
  expect(choose(half, { ...params, pressDiceShare: 0.49 })).toEqual([1, 2]);
});

it('presses below the dice cutoff when leading a duel', () => {
  const cfg = { ...wait, pressThreshold: -3, pressDiceShare: 0.99, lowOddsPenalty: 0 };
  const duel = lead =>
    choose(
      {
        owners: [1, 2, 1, lead ? 1 : 2, 2, 2],
        dice: [3, 3, 8, lead ? 8 : 6, 1, 1],
        paths: [[1, 2]],
      },
      cfg
    );
  expect(duel(true)).toEqual([1, 2]);
  expect(duel(false)).toBeNull();
});

it('presses an 8v8 as a clear leader but cannot use closeout on a tie (#115)', () => {
  expect(decision(createGameMock(closeout), ai_expectimax)).toEqual([3, 4]);
  const tied = { ...closeout, owners: [1, 1, 1, 2, 2, 2] };
  expect(choose(tied, { ...wait, closeoutThreshold: -50 })).toBeNull();
});

it('the risk penalty can turn a coin flip into a pass or favor a safer edge', () => {
  const risky = {
    owners: [1, 3, 1, 2, 2, 2],
    dice: [3, 3, 4, 1, 5, 5],
    paths: [
      [1, 2],
      [3, 4, 5, 6],
    ],
  };
  const gamble = lowOddsPenalty => choose(dominant, { pressThreshold: -1, lowOddsPenalty });
  expect(gamble(0)).toEqual([1, 4]);
  expect(gamble(20)).toBeNull();

  const pick = lowOddsPenalty =>
    choose(risky, { searchDepth: 1, attackThreshold: -50, lowOddsPenalty });
  expect(pick(0)).toEqual([1, 2]);
  expect(pick(20)).toEqual([3, 4]);
});
