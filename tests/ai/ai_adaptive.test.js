import { ai_adaptive } from '../../src/ai/ai_adaptive.js';
import { createGameMock, decision } from '../mocks/gameMock.js';

function choose(fixture) {
  const game = createGameMock(fixture);
  game.random = () => 0.99;
  return decision(game, ai_adaptive);
}

it('only attacks ties at full strength and waits at a tied four-player frontier (#115)', () => {
  expect(choose({ owners: [1, 2], dice: [3, 3], paths: [[1, 2]] })).toBeNull();
  const frontier = owners => choose({ owners, dice: owners.map(() => 8), paths: [[1, 4]] });
  expect(frontier([1, 1, 1, 2, 2, 3])).toEqual([1, 4]);
  expect(frontier([1, 1, 1, 2, 2, 2, 3, 3, 4])).toBeNull();
});

it('starts favoring the three-way junction when the midgame opens', () => {
  const position = n => {
    const owners = Array.from({ length: n }, (_, i) => [1, 2, 2, 3, 4][i % 5]);
    return choose({
      owners,
      dice: [4, ...Array(n - 1).fill(1)],
      paths: [
        [2, 1, 3],
        [4, 3, 5],
      ],
    });
  };
  expect(position(17)).toEqual([1, 2]);
  expect(position(18)).toEqual([1, 3]);
});

it('closes three borders while fragmented and expands once connected', () => {
  const fixture = {
    owners: [1, 2, 1, 1, 1, 2, 3, 4, 5],
    dice: [5, 1, 1, 1, 5, 1, 3, 3, 3],
    paths: [
      [1, 2, 3],
      [2, 4],
      [5, 6, 7],
      [6, 8],
      [6, 9],
    ],
  };
  expect(choose(fixture)).toEqual([1, 2]);
  fixture.paths.push([1, 3, 4, 5]);
  expect(choose(fixture)).toEqual([5, 6]);
});

it('risks exposing the leader to a counterattack only with reinforcements', () => {
  const fixture = {
    owners: [1, 2, 2, ...Array(15).fill(1)],
    dice: [4, 3, 4, ...Array(15).fill(1)],
    paths: [
      [1, 2, 3],
      [1, 4],
    ],
  };
  expect(choose(fixture)).toBeNull();
  expect(choose({ ...fixture, stock: 5 })).toEqual([1, 2]);
});

it('samples from the top candidates only when the first draw favors risk', () => {
  const game = createGameMock({
    owners: [1, 2, 2, 2, 2],
    dice: [6, 1, 2, 3, 4],
    paths: [
      [2, 1, 3],
      [4, 1, 5],
    ],
  });
  game.random = vi.fn(() => 0.99).mockReturnValueOnce(0.01);
  expect(decision(game, ai_adaptive)).toEqual([1, 3]);
  expect(decision(game, ai_adaptive)).toEqual([1, 2]);
  expect(game.random).toHaveBeenCalledTimes(3);
});
