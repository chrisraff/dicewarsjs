import { ai_default } from '../../src/ai/ai_default.js';
import { ai_example } from '../../src/ai/ai_example.js';
import { ai_defensive } from '../../src/ai/ai_defensive.js';
import { ai_adaptive } from '../../src/ai/ai_adaptive.js';
import { ai_lookahead } from '../../src/ai/ai_lookahead.js';
import { ai_expectimax } from '../../src/ai/ai_expectimax.js';
import { ai_strategist } from '../../src/ai/ai_strategist.js';
import { createGameMock, decision } from '../mocks/gameMock.js';

const bots = {
  ai_default,
  ai_example,
  ai_defensive,
  ai_adaptive,
  ai_lookahead,
  ai_expectimax,
  ai_strategist,
};
for (const [name, bot] of Object.entries(bots)) {
  it(`${name} passes without spending RNG when only opponents can attack`, () => {
    const game = createGameMock({ owners: [1, 2, 3], dice: [1, 5, 3], paths: [[1, 2, 3]] });
    game.random = vi.fn();
    expect(bot(game)).toBe(0);
    expect([game.area_from, game.area_to]).toEqual([0, 0]);
    expect(game.random).not.toHaveBeenCalled();
  });

  it(`${name} attacks as the ninth seat and respects adjacency`, () => {
    const game = createGameMock({
      currentPlayer: 8,
      owners: [8, 2, 2],
      dice: [5, 1, 1],
      paths: [[1, 3]],
    });
    expect(decision(game, bot)).toEqual([1, 3]);
  });

  it(`${name} declines an exposed 2v5 attack`, () => {
    const game = createGameMock({ owners: [1, 2, 2], dice: [2, 5, 5], paths: [[1, 2, 3]] });
    expect(decision(game, bot)).toBeNull();
  });
}

it('Basic samples weaker neighbors only, in ascending territory order', () => {
  const game = createGameMock({
    owners: [1, 2, 2, 3, 3],
    dice: [3, 3, 2, 1, 4],
    paths: [
      [4, 1, 3],
      [5, 1, 2],
    ],
  });
  game.random = () => 0;
  expect(decision(game, ai_example)).toEqual([1, 3]);
  game.random = () => 0.99;
  expect(decision(game, ai_example)).toEqual([1, 4]);
});

describe('Default', () => {
  it('recounts and ranks by dice, breaking ties by seat', () => {
    const game = createGameMock({ owners: [1, 2, 3, 1], dice: [5, 8, 7, 2] });
    game.player[1].dice_c = 0;
    ai_default(game);
    expect(game.player.slice(1, 4).map(p => p.dice_c)).toEqual([7, 8, 7]);
    expect(game.player.slice(1, 4).map(p => p.dice_jun)).toEqual([1, 0, 2]);
  });

  it('avoids fighting a third party while a rival holds more than 40% of all dice', () => {
    const game = createGameMock({ owners: [1, 2, 3], dice: [2, 8, 1], paths: [[1, 3]] });
    expect(decision(game, ai_default)).toBeNull();
  });

  it('draws for every tie, including forced attacks against the leader, before selecting', () => {
    const game = createGameMock({
      owners: [1, 2, 3, 3, 4],
      dice: [3, 3, 3, 1, 2],
      paths: [[2, 1, 3]],
    });
    // Neither side leads on edge 1→2. At the 10% boundary only 1→3 qualifies.
    game.random = vi.fn(() => 0.1);
    expect(decision(game, ai_default)).toEqual([1, 3]);
    expect(game.random).toHaveBeenCalledTimes(3);
    game.random = () => 0.11;
    expect(decision(game, ai_default)).toEqual([1, 2]);
  });
});

describe('Defensive', () => {
  it('accepts equal stacks only at maximum dice', () => {
    for (const n of [7, 8]) {
      const game = createGameMock({ owners: [1, 2], dice: [n, n], paths: [[1, 2]] });
      expect(decision(game, ai_defensive)).toEqual(n === 8 ? [1, 2] : null);
    }
  });

  it('avoids a weak target protected by a stronger friendly stack', () => {
    const game = createGameMock({ owners: [1, 2, 2], dice: [3, 1, 4], paths: [[1, 2, 3]] });
    expect(decision(game, ai_defensive)).toBeNull();
  });

  it('protects a five-area group against two threats unless it has reinforcements', () => {
    const game = createGameMock({
      owners: [1, 1, 1, 1, 1, 2, 3],
      dice: [4, 1, 1, 1, 1, 3, 5],
      paths: [
        [1, 2, 3, 4, 5],
        [6, 1, 7],
      ],
    });
    expect(decision(game, ai_defensive)).toBeNull();
    game.player[1].stock = 1;
    expect(decision(game, ai_defensive)).toEqual([1, 6]);
  });

  it('prioritizes a single enemy, then dice, then connectivity, then the last edge', () => {
    const fixture = {
      owners: [1, 2, 1, 2, 1, 3],
      dice: [3, 1, 3, 1, 1, 1],
      paths: [
        [1, 2],
        [3, 4],
      ],
    };
    const choose = (dice, extra) =>
      decision(
        createGameMock({ ...fixture, dice, paths: [...fixture.paths, ...extra] }),
        ai_defensive
      );
    expect(choose(fixture.dice, [])).toEqual([3, 4]);
    expect(choose(fixture.dice, [[1, 5]])).toEqual([1, 2]);
    expect(choose([4, 1, 3, 1, 1, 1], [[3, 5]])).toEqual([1, 2]);
    expect(choose([4, 1, 3, 1, 1, 1], [[1, 6]])).toEqual([3, 4]);
  });
});
