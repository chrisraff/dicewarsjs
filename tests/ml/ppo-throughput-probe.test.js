import {
  makeStubChooseAction,
  mergeShards,
  mulberry32,
  percentilesFromHist,
  recommendMaxEdges,
  runProbeShard,
  splitEpisodes,
} from '../../scripts/lib/ppo-probe-core.mjs';
import { mixSeed, runEpisodeShards } from '../../scripts/lib/ppo-probe-runner.mjs';
import { resolveBotsByName } from '../../scripts/lib/selfplay-core.mjs';

it('samples legal moves from the seeded stream and selects the trailing STOP', () => {
  const pick = makeStubChooseAction('random', mulberry32(7));
  const observations = [1, 2, 5, 64, 130].map(n => ({ moves: Array(n) }));
  expect(observations.map(pick)).toEqual([0, 0, 4, 44, 67]);
  expect(observations.map(makeStubChooseAction('stop'))).toEqual([0, 1, 4, 63, 129]);
  expect(() => makeStubChooseAction('greedy')).toThrow(/unknown learner/);
});

it('uses nearest ranks, including empty and unsorted requests, and sizes the action pad', () => {
  expect(percentilesFromHist([0, 5, 0, 4, 1], [100, 90, 50])).toEqual({
    50: 1,
    90: 3,
    100: 4,
    total: 10,
    max: 4,
    mean: 2.1,
  });
  expect(percentilesFromHist([], [50])).toEqual({ 50: 0, total: 0, max: 0, mean: 0 });
  expect([0, 8, 9, 32, 33].map(recommendMaxEdges)).toEqual([8, 8, 16, 32, 64]);
});

it('splits excess episodes first and assigns no work to surplus workers', () => {
  expect(splitEpisodes(10, 3)).toEqual([4, 3, 3]);
  expect(splitEpisodes(2, 4)).toEqual([1, 1, 0, 0]);
});

it('matches a sequential replay of each worker’s seeded episodes', async () => {
  const cfg = {
    seatNames: ['Default', 'Defensive'],
    learner: 'random',
    learnerSeat: 0,
    maxAreas: 32,
    maxTurns: 15,
    seedBase: 13,
    episodes: 3,
    workers: 2,
  };
  const url = new URL('../../scripts/lib/ppo-probe-worker.mjs', import.meta.url);
  const { shards } = await runEpisodeShards(cfg, runProbeShard, url);
  const seats = resolveBotsByName(cfg.seatNames);
  for (const [index, episodes, seedBase] of [
    [0, 2, 13],
    [1, 1, 15],
  ]) {
    const expected = runProbeShard({
      ...cfg,
      seats,
      episodes,
      seedBase,
      maxEdgesCap: 1500,
      prngSeed: mixSeed(13, index + 1),
    });
    const worker = shards[index];
    for (const key of [
      'hist',
      'botCalls',
      'learnerDecisions',
      'totalTurns',
      'wins',
      'eliminations',
    ]) {
      expect(worker[key]).toEqual(expected[key]);
    }
  }
});

it('merges uneven histograms and opponent timings, excluding elapsed time', () => {
  const first = {
    elapsedMs: 10,
    episodesRun: 1,
    totalTurns: 6,
    learnerDecisions: 3,
    wins: 1,
    hist: [0, 1, 2],
    overflow: 0,
    botMs: { BC: 3 },
    botCalls: { BC: 6 },
  };
  const second = {
    ...first,
    wins: 0,
    eliminations: 1,
    hist: [0, 0, 1, 1],
    overflow: 1,
    botMs: { BC: 2, Default: 9 },
    botCalls: { BC: 4, Default: 3 },
  };
  expect(mergeShards([first, second])).toEqual({
    episodesRun: 2,
    totalTurns: 12,
    learnerDecisions: 6,
    wins: 1,
    eliminations: 1,
    hist: [0, 1, 3, 1],
    overflow: 1,
    botMs: { BC: 5, Default: 9 },
    botCalls: { BC: 10, Default: 3 },
  });
});
