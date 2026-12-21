import { runRoundRobin, runSingleElimination } from '../../src/arena/tournament.js';
import { adaptLegacyBot } from '../../src/arena/legacyBotAdapter.js';
import { ai_example } from '../../src/ai/ai_example.js';
import { ai_default } from '../../src/ai/ai_default.js';

const bots = Array.from('ABCDE', (name, i) => ({
  name,
  fn: adaptLegacyBot(i % 2 ? ai_default : ai_example),
}));
afterEach(() => vi.restoreAllMocks());

it('plays each three-seat combination, scoring three for a win and one for a draw', () => {
  const calls = [];
  const result = runRoundRobin({
    bots,
    playersPerGame: 3,
    gamesPerPairing: 1,
    onMatchComplete: (r, i, m) => calls.push([r, i, m.config.seed]),
  });
  expect(result.totalGames).toBe(10);
  expect(calls).toEqual(Array.from({ length: 10 }, (_, i) => [i, 0, i + 1]));
  const matches = result.rounds.flat();
  expect(matches.map(m => m.botNames.join(''))).toEqual([
    'ABC',
    'ABD',
    'ABE',
    'ACD',
    'ACE',
    'ADE',
    'BCD',
    'BCE',
    'BDE',
    'CDE',
  ]);
  expect(matches.some(m => m.result.winner === null)).toBe(true);
  for (const row of result.standings) {
    const own = matches.filter(m => m.botNames.includes(row.name));
    const wins = own.filter(m => m.result.winnerName === row.name).length;
    const draws = own.filter(m => m.result.winner === null).length;
    expect(row).toMatchObject({
      wins,
      losses: 6 - wins - draws,
      points: 3 * wins + draws,
      gamesPlayed: 6,
      errors: 0,
      invalidMoves: 0,
      maxMovesHit: 0,
    });
  }
  expect(result.standings).toEqual(
    [...result.standings].sort((a, b) => b.points - a.points || b.elo - a.elo)
  );
  expect(result.champion).toBe(result.standings[0].name);
});

it('advances by series wins, then Elo, and crowns the bracket winner even with fewer points', () => {
  const progress = [];
  const result = runSingleElimination({
    bots,
    gamesPerRound: 2,
    onMatchComplete: (round, game) => progress.push([round, game]),
  });
  expect(result.rounds.map(round => round.map(m => m.botNames.join('')))).toEqual([
    ['AB', 'AB', 'CD', 'CD'],
    ['BC', 'BC'],
    ['BE', 'BE'],
  ]);
  expect(progress).toEqual([
    [0, 0],
    [0, 1],
    [0, 0],
    [0, 1],
    [1, 0],
    [1, 1],
    [2, 0],
    [2, 1],
  ]);
  const final = result.rounds.at(-1);
  expect(final.every(m => m.result.winnerName === 'E')).toBe(true);
  expect(final[0].playerIndices).toEqual([1, 4]);
  expect(result.standings[0].name).toBe('B');
  expect(result.champion).toBe('E');
});

it.each([runRoundRobin, runSingleElimination])(
  '%s rejects unfair setups and flags a bot that never plays',
  run => {
    expect(() => run({ bots, handicap: { playerId: 0, level: 1 } })).toThrow(/handicap/);
    expect(() => run({ bots: [bots[0], bots[0]] })).toThrow(/unique/);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const broken = {
      name: 'bad',
      fn: () => {
        throw new Error('crashed');
      },
    };
    const result = run({ bots: [bots[0], broken], maxTurns: 4 });
    expect(result.flagged).toMatchObject([{ name: 'bad', errors: 6, turns: 6, errorFraction: 1 }]);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/Tournament.*bad/));
    expect(result.rounds.flat().every(m => m.result.finalState.config.handicap === null)).toBe(
      true
    );
  }
);

it('rejects malformed combination sizes before building the bracket', () => {
  for (const playersPerGame of [-1, 0, 1.5, NaN]) {
    expect(() => runRoundRobin({ bots, playersPerGame })).toThrow(/playersPerGame/);
  }
});
