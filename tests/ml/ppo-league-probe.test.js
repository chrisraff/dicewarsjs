import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createGame } from '../../src/engine/GameRunner.js';
import { createBotState } from '../../src/arena/botState.js';
import {
  ENCODING_VERSION,
  encodeObservationForInference,
} from '../../src/arena/encodeObservation.js';
import { argmax, forward } from '../../src/ai/bcForward.js';
import { BC_POLICY as PPO_POLICY } from '../../src/ai/ppoPolicyWeights.js';
import { BC_POLICY as BC_WEIGHTS } from '../../src/ai/bcPolicyWeights.js';

import { makeLeague } from '../../scripts/lib/ppo-league.mjs';
import {
  fieldShape,
  reserveDistinctCount,
  buildProxySpecs,
  buildSnapshotManifest,
  makePolicyChooseAction,
  mergeLeagueShards,
  steadyStateSec,
  projectBudget,
  runLeagueProbeShard,
} from '../../scripts/lib/ppo-league-probe-core.mjs';
import {
  parseArgs,
  numArg,
  parseRSweep,
  assertPoolCapFitsPool,
} from '../../scripts/ppo-league-probe.mjs';

const DEFAULT_OPPONENTS = 'ai_lookahead,ai_strategist,ai_expectimax,ai_bc,ai_defensive';

// These use the actual policies and engine. Coverage instrumentation slows synchronous games.
vi.setConfig({ testTimeout: 30_000 });

it('splits a bare pool evenly and gives explicit counts priority over pool size', () => {
  expect(buildProxySpecs({ poolSize: 3 })).toEqual([
    { id: 'ppo-1', step: 100, source: 'ppo' },
    { id: 'ppo-2', step: 200, source: 'ppo' },
    { id: 'bc-3', step: 300, source: 'bc' },
  ]);
  const specs = buildProxySpecs({ mix: 'bc1,ppo2', poolSize: 9 });
  expect(specs.map(s => s.source)).toEqual(['bc', 'ppo', 'ppo']);
  expect(() => buildProxySpecs({ mix: 'ppo4,nope' })).toThrow(/bad mix token/);
  expect(() => buildProxySpecs({ mix: 'ppo4,bc' })).toThrow(/all-counted .* all-bare/);
  expect(() => buildProxySpecs({ mix: 'ppo0' })).toThrow(/zero snapshots/);
});

describe('real PFSP draws and rollout bookkeeping', () => {
  let dir;
  let config;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'probe-league-'));
    const specs = buildProxySpecs({ poolSize: 4 });
    config = {
      manifestPath: buildSnapshotManifest(dir, { specs }),
      leagueOpts: { baselineCsv: DEFAULT_OPPONENTS, count: 3, reserveBaselines: 2 },
      learner: 'policy',
      learnerSeat: 0,
      maxAreas: 32,
      maxTurns: 70,
      seedBase: 1,
      episodes: 4,
      prngSeed: 7,
      maxEdgesCap: 18,
      expectedSnapshots: 4,
    };
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('loads both intended policies and predicts the actual reserve count', async () => {
    const manifest = JSON.parse(readFileSync(config.manifestPath, 'utf8'));
    expect(manifest.encodingVersion).toBe(ENCODING_VERSION);
    for (const { id, weights } of manifest.snapshots) {
      const shim = readFileSync(join(dir, weights), 'utf8');
      expect(shim).toContain(`/${id.split('-')[0]}PolicyWeights.js`);
    }

    const distinct = reserveDistinctCount(`${DEFAULT_OPPONENTS}, ai_lookahead, ,ai_bc`);
    expect(distinct).toBe(4);
    for (const reserveBaselines of [0, 2, 6]) {
      const league = makeLeague({
        baselineCsv: DEFAULT_OPPONENTS,
        count: 6,
        learnerSeat: 0,
        snapshotManifest: config.manifestPath,
        reserveBaselines,
      });
      expect(await league.refresh()).toEqual({ added: 4, poolSize: 4 });
      const { drawn } = league.draw(99);
      const { reserveCount, pfspCount } = fieldShape(reserveBaselines, 6, distinct);
      expect(drawn.filter(s => s.kind === 'baseline')).toHaveLength(reserveCount);
      expect(drawn.filter(s => s.kind === 'snapshot')).toHaveLength(pfspCount);
    }
  });

  it('stops and books learner wins or eliminations in the throughput pass', async () => {
    const r = await runLeagueProbeShard({ ...config, terminateOnElimination: true, record: true });
    const { decisiveGames, truncatedGames, noSeatBeatGames } = r.leagueStats;
    expect(decisiveGames + truncatedGames).toBe(config.episodes);
    expect(decisiveGames).toBe(r.wins + r.eliminations);
    expect(noSeatBeatGames).toBe(0);
    expect(r.hist.reduce((a, b) => a + b, 0) + r.overflow).toBe(r.learnerDecisions);
    expect(r.botCalls.snapshot).toBeGreaterThan(0);
  });

  it('runs full games without updating the win-rate book in the stalemate pass', async () => {
    const r = await runLeagueProbeShard({
      ...config,
      terminateOnElimination: false,
      record: false,
    });
    expect(r.episodesRun).toBe(config.episodes);
    expect(r.globalDecisive).toBeGreaterThan(0);
    expect(r.leagueStats).toMatchObject({ decisiveGames: 0, truncatedGames: 0, bookSize: 0 });
  });

  it('refuses both missing and evicted snapshots before measuring throughput', async () => {
    await expect(runLeagueProbeShard({ ...config, expectedSnapshots: 99 })).rejects.toThrow(
      /loaded 4 snapshots \(live pool 4\), expected 99/
    );
    config.leagueOpts.poolCap = 2;
    await expect(runLeagueProbeShard(config)).rejects.toThrow(
      /loaded 4 snapshots \(live pool 2\), expected 4/
    );
  });
});

it('uses each policy’s greedy action on a legal observation and rejects stale encodings', () => {
  const state = createGame({ seed: 4, playerCount: 7, recordHistory: false });
  const board = createBotState(state, state.turnOrder[state.currentPlayerIndex]);
  for (const policy of [PPO_POLICY, BC_WEIGHTS]) {
    const encoded = encodeObservationForInference(board, { maxAreas: policy.config.maxAreas });
    expect(encoded.moves.length).toBeGreaterThan(1);
    expect(makePolicyChooseAction(policy)(encoded)).toBe(argmax(forward(policy, encoded).logits));
  }
  expect(() => makePolicyChooseAction({ ...PPO_POLICY, encodingVersion: 999 })).toThrow(
    /encodingVersion/
  );
});

it('weights rates by game count, adds independent books and counts the shared pool once', () => {
  const empty = mergeLeagueShards([]);
  function shard(decisiveGames, truncatedGames, poolSize, bookSize) {
    return {
      ...empty,
      episodesRun: decisiveGames + truncatedGames,
      globalDecisive: decisiveGames,
      leagueStats: {
        decisiveGames,
        truncatedGames,
        poolSize,
        loadedSnapshots: poolSize,
        bookSize,
        noSeatBeatGames: 1,
        decisiveRate: decisiveGames / (decisiveGames + truncatedGames),
      },
    };
  }
  const result = mergeLeagueShards([shard(1, 9, 8, 5), shard(80, 10, 6, 7), empty]);
  expect(result.episodesRun).toBe(100);
  expect(result.globalDecisive).toBe(81);
  expect(result.leagueStats).toEqual({
    decisiveGames: 81,
    truncatedGames: 19,
    decisiveRate: 0.81,
    noSeatBeatGames: 2,
    poolSize: 8,
    loadedSnapshots: 8,
    bookSize: 12,
  });
  expect(mergeLeagueShards([]).leagueStats.decisiveRate).toBe(0);
});

it('bases the budget on the slowest active worker, falling back to wall time only if idle', () => {
  const shards = [100, 300, 0].map(elapsedMs => ({ elapsedMs }));
  expect(steadyStateSec(shards, 9999)).toBe(0.3);
  expect(steadyStateSec([{ elapsedMs: 0 }], 500)).toBe(0.5);
  const grade = steps => projectBudget(steps / (12 * 3600)).verdict;
  expect([2e6, 2e6 - 1, 5e5, 5e5 - 1].map(grade)).toEqual(['GREEN', 'YELLOW', 'YELLOW', 'RED']);
});

it('parses bare JSON and reserve sweeps and rejects unsafe pool budgets', () => {
  const opts = parseArgs(['--players=7', '--r-sweep=0,3,4', '--json']);
  expect(opts.json).toBe('true');
  expect(numArg(opts, 'players', 2)).toBe(7);
  expect(parseRSweep(opts, 3)).toEqual([0, 3, 4]);
  expect(parseRSweep({}, 3)).toEqual([3]);
  expect(() => parseRSweep({ 'r-sweep': '3,-1' }, 3)).toThrow(/non-negative integer/);
  expect(() => parseRSweep({ 'r-sweep': '3,1.5' }, 3)).toThrow(/non-negative integer/);
  expect(() => parseArgs(['--bogus=1'])).toThrow(/Unknown flag/);
  expect(() => parseArgs(['notaflag'])).toThrow(/Malformed argument/);
  expect(() => numArg({ players: 'x' }, 'players', 7)).toThrow(/not a finite number/);
  assertPoolCapFitsPool(8, 8);
  expect(() => assertPoolCapFitsPool(2, 6)).toThrow(/--pool-cap 2 < pool size 6/);
});

it('reports actual worker and snapshot counts even with more workers than games', () => {
  const text = execFileSync(
    process.execPath,
    [
      'scripts/ppo-league-probe.mjs',
      '--workers=2',
      '--episodes=1',
      '--global-episodes=1',
      '--players=4',
      '--reserve-baselines=2',
      '--pool-size=2',
      '--max-turns=8',
    ],
    { cwd: new URL('../../', import.meta.url), encoding: 'utf8', timeout: 30_000, stdio: 'pipe' }
  );
  expect(text).toContain('2 workers, 1 game');
  expect(text).toContain('pool 2 loaded 2');
  expect(text).toMatch(/PASS B .*global.*\/1 full games/);
});
