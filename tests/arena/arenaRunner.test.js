import { runArena } from '../../src/arena/arenaRunner.js';
import { adaptLegacyBot } from '../../src/arena/legacyBotAdapter.js';
import { ai_example } from '../../src/ai/ai_example.js';
import { ai_default } from '../../src/ai/ai_default.js';
import { OBSERVATION_SCHEMA_VERSION } from '../../src/arena/trajectoryExport.js';

const bots = [
  { name: 'a', fn: adaptLegacyBot(ai_example) },
  { name: 'b', fn: adaptLegacyBot(ai_default) },
];

afterEach(() => vi.restoreAllMocks());

it('aggregates one seeded series, sorted by Elo, with or without retained matches', () => {
  const config = { bots: [...bots, { ...bots[0], name: 'c' }], gameCount: 4, baseSeed: 20 };
  const warn = vi.spyOn(console, 'warn');
  const result = runArena(config);
  expect(result).toMatchObject({ totalGames: 4, failedGames: 0, aborted: false, flagged: [] });
  expect(warn).not.toHaveBeenCalled();
  expect(result.matches.map(m => m.config.seed)).toEqual([20, 21, 22, 23]);
  for (const match of result.matches) {
    expect(match.finalState.config.handicap).toBeNull();
    expect(match.trajectory).toBeUndefined();
  }

  const ratings = result.bots.map(bot => bot.elo);
  expect(ratings).toEqual([...ratings].sort((a, b) => b - a));
  expect(result.bots).toHaveLength(3);
  for (const bot of result.bots) {
    const wins = result.matches.filter(m => m.winnerName === bot.name).length;
    expect(bot).toMatchObject({ gamesPlayed: 4, wins, errors: 0, invalidMoves: 0, maxMovesHit: 0 });
    expect(bot.attackWinRate).toBeGreaterThanOrEqual(0);
    expect(bot.attackWinRate).toBeLessThanOrEqual(1);
  }
  const onGameComplete = vi.fn();
  const streamed = runArena({ ...config, retainMatches: false, onGameComplete });
  expect(streamed).toEqual({ ...result, matches: [] });
  expect(onGameComplete.mock.calls).toEqual(result.matches.map((match, i) => [i, match]));
});

it('uses the supplied initial ratings, falling back to 1200 for omitted seats', () => {
  const result = runArena({ bots, initialRatings: { a: 1500 }, gameCount: 1 });
  const [first, second] = result.bots;
  expect(first.name).toBe('a');
  expect(first.elo).toBeGreaterThan(1400);
  expect(first.elo + second.elo).toBeCloseTo(2700, 0);
});

it('forwards both trajectory and step capture when history is off', () => {
  const onStep = vi.fn();
  const { matches } = runArena({
    bots,
    gameCount: 2,
    recordHistory: false,
    recordTrajectory: true,
    onStep,
  });
  for (const { trajectory, finalState } of matches) {
    expect(finalState.history).toHaveLength(0);
    expect(trajectory.observationSchemaVersion).toBe(OBSERVATION_SCHEMA_VERSION);
    expect(trajectory.actions.length).toBeGreaterThan(0);
  }
  expect(onStep).toHaveBeenCalledTimes(
    matches.reduce((n, m) => n + m.trajectory.actions.length, 0)
  );
});

it('reports failed matches to the caller and aborts only after five attempts', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const onGameComplete = vi.fn();
  const onStep = () => {
    throw new Error('failed capture');
  };
  const result = runArena({ bots, gameCount: 20, onStep, onGameComplete });
  expect(result).toMatchObject({ totalGames: 0, failedGames: 5, aborted: true, matches: [] });
  expect(onGameComplete.mock.calls).toEqual([0, 1, 2, 3, 4].map(i => [i, null]));
  expect(warn).toHaveBeenCalledWith(expect.stringContaining('Aborting'));
});

it('distinguishes a broken bot from a healthy losing bot in logs and results', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const broken = {
    name: 'broken',
    fn: () => {
      throw new Error('boom');
    },
  };
  const result = runArena({ bots: [broken, bots[1]], gameCount: 3 });
  expect(result.flagged).toMatchObject([{ name: 'broken', errorFraction: 1 }]);
  const stats = result.bots.find(b => b.name === 'broken');
  expect(stats.errors).toBeGreaterThan(0);
  expect(stats.avgAttacks).toBe(0);
  expect(warn).toHaveBeenCalledWith(expect.stringMatching(/bot "broken".*error fraction 100\.0%/s));
});

it('rejects invalid fields before entering the match loop', () => {
  expect(() => runArena({ bots: [bots[0], bots[0]] })).toThrow(/unique/i);
  expect(() => runArena({ bots, handicap: { playerId: 0, level: 1 } })).toThrow(/handicap/);
});
