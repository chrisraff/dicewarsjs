import { runArena } from '../../src/arena/arenaRunner.js';
import { PLAYER_VISIBLE_BOTS } from '../../src/arena/builtInBots.js';
import { runCompetition } from '../../src/arena/competition.js';
import * as matchRunner from '../../src/arena/matchRunner.js';
import * as replayFormat from '../../src/arena/replayFormat.js';
import { runRoundRobin, runSingleElimination } from '../../src/arena/tournament.js';

// Three players exercise both an all-player round and an elimination bye.
// Reversed selection order simulates removing a seat and then toggling it back on.
const bots = PLAYER_VISIBLE_BOTS.slice(-3);
const botIds = bots.map(bot => bot.id).reverse();
const request = { mode: 'arena', botIds, games: 2, baseSeed: 37 };

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('browser competition', () => {
  it.each([
    ['arena', runArena, 'gameCount', 2],
    ['round-robin', runRoundRobin, 'gamesPerPairing', 2],
    ['single-elimination', runSingleElimination, 'gamesPerRound', 4],
  ])(
    'matches the seeded %s runner and sends only the last replay',
    async (mode, run, count, expected) => {
      const direct = run({ bots, baseSeed: request.baseSeed, [count]: request.games });
      const last = direct.matches?.at(-1) ?? direct.rounds.at(-1).at(-1).result;
      const replay = replayFormat.createReplay(
        last,
        last.botStats.map(bot => bot.name)
      );
      replay.metadata.timestamp = expect.any(String);

      const progress = [];
      const result = await runCompetition({ ...request, mode }, n => progress.push(n));

      expect(progress).toEqual(Array.from({ length: expected }, (_, i) => i + 1));
      expect(result).toEqual({
        bots: direct.bots ?? direct.standings,
        flagged: direct.flagged,
        totalGames: expected,
        failedGames: 0,
        ...(mode === 'arena'
          ? { aborted: direct.aborted, avgTurns: direct.avgTurns }
          : { champion: direct.champion }),
        replay,
      });
      expect(structuredClone(result)).toEqual(result);
    }
  );

  it.each([
    ['arena', runArena, 'gameCount'],
    ['round-robin', runRoundRobin, 'gamesPerPairing'],
    ['single-elimination', runSingleElimination, 'gamesPerRound'],
  ])('lets %s stream completed matches without retaining their histories', (_mode, run, count) => {
    const streamed = run({ bots, [count]: 1, maxTurns: 4, retainMatches: false });
    expect(streamed.totalGames).toBeGreaterThan(0);
    expect(streamed.matches ?? streamed.rounds.flat()).toEqual([]);
  });

  it.each(['arena', 'round-robin', 'single-elimination'])(
    'reports unreliable %s standings when a bot repeatedly fails',
    async mode => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      vi.spyOn(bots[0], 'fn').mockImplementation(() => {
        throw new Error('Bot failed');
      });
      const result = await runCompetition({ ...request, mode, games: 1 });
      expect(result.flagged.map(bot => bot.name)).toEqual([bots[0].name]);
      expect(result.failedGames).toBe(0);
    }
  );

  it.each(['arena', 'round-robin', 'single-elimination'])(
    'counts failed %s attempts and keeps the last successful game',
    async mode => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const play = matchRunner.runMatch;
      vi.spyOn(matchRunner, 'runMatch')
        .mockImplementationOnce(play)
        .mockImplementation(() => {
          throw new Error('Match failed');
        });
      const progress = [];
      const result = await runCompetition({ ...request, mode }, n => progress.push(n));
      expect(result.totalGames).toBe(1);
      expect(result.failedGames).toBe(mode === 'single-elimination' ? 3 : 1);
      expect(progress.at(-1)).toBe(result.totalGames + result.failedGames);
      expect(result.replay.config.seed).toBe(request.baseSeed);
    }
  );

  it('reports an aborted arena without inventing a replay', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(matchRunner, 'runMatch').mockImplementation(() => {
      throw new Error('Match failed');
    });
    const progress = vi.fn();
    const result = await runCompetition({ ...request, games: 25 }, progress);
    expect(result).toMatchObject({
      aborted: true,
      totalGames: 0,
      failedGames: 5,
      avgTurns: 0,
      replay: null,
    });
    expect(progress).toHaveBeenCalledTimes(5);
  });

  it('keeps the previous replay and standings when replay creation fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const create = replayFormat.createReplay;
    const failure = new Error('Replay failed');
    vi.spyOn(replayFormat, 'createReplay')
      .mockImplementationOnce(create)
      .mockImplementationOnce(() => {
        throw failure;
      });
    const result = await runCompetition(request);
    expect(result.totalGames).toBe(2);
    expect(result.replay.config.seed).toBe(request.baseSeed);
    // The whole error, so the stack survives into the worker's console.
    expect(warn).toHaveBeenCalledWith('[Competition] Replay creation failed:', failure);
  });

  it.each([
    [{ botIds: ['ai_default'] }, /at least two/],
    [{ botIds: ['ai_ppo', 'ai_default'] }, /roster/],
    [{ botIds: ['ai_default', 'ai_default'] }, /distinct/],
    [{ games: 0 }, /game count/],
    [{ baseSeed: NaN }, /seed/],
    [{ mode: 'unknown' }, /format/],
    [{ handicap: { playerId: 0, level: 1 } }, /handicap/],
  ])('rejects invalid competition options %j before starting', async (overrides, message) => {
    const progress = vi.fn();
    await expect(runCompetition({ ...request, ...overrides }, progress)).rejects.toThrow(message);
    expect(progress).not.toHaveBeenCalled();
  });
});

it('posts numeric progress followed by one result, or one error for a rejected request', async () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  const messages = [];
  vi.stubGlobal('self', { postMessage: message => messages.push(structuredClone(message)) });
  await import('../../src/arena/competitionWorker.js');
  await self.onmessage({ data: request });
  expect(messages).toEqual([
    { progress: 1 },
    { progress: 2 },
    { result: expect.objectContaining({ totalGames: 2, replay: expect.any(Object) }) },
  ]);

  messages.length = 0;
  await self.onmessage({ data: { ...request, games: Infinity } });
  expect(messages).toEqual([{ error: expect.stringMatching(/game count/) }]);
  // Only the message crosses the boundary, so the worker logs the stack itself.
  expect(logged).toHaveBeenCalledOnce();
  expect(logged).toHaveBeenCalledWith(
    '[Competition] Run failed:',
    expect.objectContaining({ message: expect.stringMatching(/game count/) })
  );
});
