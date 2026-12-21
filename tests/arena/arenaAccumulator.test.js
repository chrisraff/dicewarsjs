import {
  createArenaAccumulator,
  accumulateMatch,
  finalizeArenaStats,
} from '../../src/arena/arenaAccumulator.js';

it('keeps scores by name across rotated seats and averages only the games each bot played', () => {
  const bots = ['a', 'b', 'constructor', '__proto__'].map(name => ({ name }));
  const acc = createArenaAccumulator(bots, { a: 1200, constructor: 1450 });
  const play = (names, winner, placements) =>
    accumulateMatch(acc, {
      winner,
      placements,
      botStats: names.map((name, i) => ({
        name,
        playerIndex: i,
        placement: placements.indexOf(i) + 1,
        finalTerritories: 2 + i,
        attacksMade: 2 + i,
        attacksWon: 1,
        turns: 4,
        errors: name === 'b' ? 3 : 0,
        invalidMoves: 0,
        maxMovesHit: 0,
      })),
    });
  play(['a', 'b'], 0, [0, 1]);
  play(['b', 'a'], null, [1, 0]);
  const warn = vi.fn();
  const result = finalizeArenaStats(acc, bots, { warn });
  expect(result.bots.map(b => b.name)).toEqual(['constructor', 'a', '__proto__', 'b']);
  expect(result.bots[0]).toMatchObject({
    gamesPlayed: 0,
    elo: 1450,
    avgPlacement: 0,
    attackWinRate: 0,
  });
  expect(result.bots[1]).toMatchObject({
    gamesPlayed: 2,
    wins: 1,
    avgPlacement: 1,
    avgAttacks: 2.5,
    avgTerritories: 2.5,
    attackWinRate: 0.4,
    elo: 1231,
  });
  expect(result.bots[2].elo).toBe(1200);
  expect(result.flagged).toMatchObject([{ name: 'b', turns: 8, errors: 6, errorFraction: 0.75 }]);
  expect(warn).toHaveBeenCalledOnce();
});
