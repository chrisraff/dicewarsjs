/**
 * Estimate throughput and decisive rates with a snapshot-heavy opponent field.
 * Keep the learner-relative and global passes separate (D-23). Supply the
 * training baseline CSV and confirm decisive rates with a single shared book.
 *
 * Usage (local smoke):
 *   npm run ppo:league-probe -- --opponents=ai_lookahead,ai_strategist,ai_expectimax,ai_bc,ai_defensive \
 *     --players=7 --reserve-baselines=3 --pool-size=8 --learner=policy --episodes=40 --workers=1 --json
 * Usage (shodan R-sweep):
 *   node scripts/ppo-league-probe.mjs --opponents=<live CSV> --players=7 --r-sweep=0,2,3,4 \
 *     --pool-size=8 --snapshot-mix=ppo4,bc4 --learner=policy --episodes=800 --global-episodes=200 \
 *     --workers=<nproc> --json
 *
 * @module scripts/ppo-league-probe
 */

import os from 'node:os';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { numArg, parseFlags } from './lib/cli-args.mjs';
import { fmtInt, fmtM, probeMetrics, runEpisodeShards } from './lib/ppo-probe-runner.mjs';
import { pathToFileURL } from 'node:url';

import { BC_POLICY as PPO_POLICY } from '../src/ai/ppoPolicyWeights.js';
import { DEFAULT_MAX_TURNS } from '../src/arena/matchRunner.js';

import {
  buildProxySpecs,
  buildSnapshotManifest,
  fieldShape,
  reserveDistinctCount,
  runLeagueProbeShard,
  mergeLeagueShards,
  steadyStateSec,
  projectBudget,
} from './lib/ppo-league-probe-core.mjs';

const WORKER_URL = new URL('./lib/ppo-league-probe-worker.mjs', import.meta.url);

/** D-23's documented stand-in field. The REAL shodan launch CSV must be confirmed before locking. */
const DEFAULT_OPPONENTS = 'ai_lookahead,ai_strategist,ai_expectimax,ai_bc,ai_defensive';

const KNOWN_FLAGS = new Set([
  'opponents',
  'players',
  'learner-seat',
  'max-areas',
  'max-turns',
  'reserve-baselines',
  'r-sweep',
  'pfsp-epsilon',
  'pfsp-k',
  'pool-cap',
  'pool-size',
  'snapshot-mix',
  'snapshot-dir',
  'learner',
  'learner-policy',
  'episodes',
  'global-episodes',
  'workers',
  'seed-base',
  'json',
]);

export { numArg };
export function parseArgs(argv) {
  return parseFlags(argv, KNOWN_FLAGS, { allowBare: true });
}

/** Parse `--r-sweep=0,2,3,4` into non-negative ints; absent → `[fallback]`. */
export function parseRSweep(opts, fallback) {
  if (opts['r-sweep'] === undefined) return [fallback];
  return opts['r-sweep']
    .split(',')
    .map(s => s.trim())
    .filter(Boolean)
    .map(s => {
      const v = Number(s);
      if (!Number.isInteger(v) || v < 0) {
        throw new Error(`--r-sweep value "${s}" must be a non-negative integer.`);
      }
      return v;
    });
}

/**
 * Reject `poolCap < poolSize` up front: the league FIFO-evicts the live pool down to `poolCap`
 * (`ppo-league.mjs`), so a smaller cap would make the probe sample a SMALLER, skewed field than the
 * requested mix. (Eviction no longer unlinks shims — disk GC moved to the producer in task E / PR-3,
 * and a missing shim is now tolerated by `refresh()` regardless — but a shrunk sampleable field still
 * misreports throughput/decisive-rate.) This tool never wants eviction, so fail the launch with an
 * actionable message instead.
 *
 * @param {number} poolCap
 * @param {number} poolSize - the number of snapshots the manifest will seat (`specs.length`)
 */
export function assertPoolCapFitsPool(poolCap, poolSize) {
  if (poolCap < poolSize) {
    throw new Error(
      `--pool-cap ${poolCap} < pool size ${poolSize}: the league would FIFO-evict ` +
        `${poolSize - poolCap} snapshot(s), so the probe would sample a smaller/skewed field than ` +
        `requested (and a multi-worker R-sweep would crash on the GC'd shim). Raise --pool-cap to >= ` +
        `the pool size — this tool assumes no eviction.`
    );
  }
}

async function runPass(cfg) {
  const { shards, wallMs } = await runEpisodeShards(cfg, runLeagueProbeShard, WORKER_URL);
  const merged = mergeLeagueShards(shards);
  const { episodesRun, globalDecisive, leagueStats } = merged;
  if (!cfg.terminateOnElimination) {
    return { globalDecisiveRate: episodesRun ? globalDecisive / episodesRun : 0, episodesRun };
  }
  const throughputSec = steadyStateSec(shards, wallMs);
  const { stepsPerSec, gamesPerSec, botBreakdown, ...perGame } = probeMetrics(
    merged,
    throughputSec
  );
  const { decisiveRate, decisiveGames, truncatedGames, noSeatBeatGames, poolSize, bookSize } =
    leagueStats;
  return {
    episodesRun,
    loadedSnapshots: leagueStats.loadedSnapshots,
    stepsPerSec,
    gamesPerSec,
    throughputSec,
    wallSec: wallMs / 1000,
    ...projectBudget(stepsPerSec),
    decisiveRate,
    decisiveGames,
    truncatedGames,
    noSeatBeatGames,
    ...perGame,
    poolSize,
    bookSize,
    botBreakdown,
  };
}

async function runForR({ R, manifestPath, shared }) {
  const { opponents, count, poolCap, pfspEpsilon, pfspK, reserveDistinct, poolSize } = shared;
  const config = {
    ...shared,
    manifestPath,
    expectedSnapshots: poolSize,
    leagueOpts: { baselineCsv: opponents, count, poolCap, reserveBaselines: R, pfspEpsilon, pfspK },
  };
  // Only the learner-relative pass contributes to the budget. Use a separate,
  // unrecorded full-game pass to detect stalemates even after learner elimination.
  // Keep the text-only counters separate from the JSON contract.
  const { episodesRun, loadedSnapshots, ...passA } = await runPass({
    ...config,
    terminateOnElimination: true,
    record: true,
  });
  const passB = await runPass({
    ...config,
    episodes: shared.globalEpisodes,
    terminateOnElimination: false,
    record: false,
  });
  const result = { R, ...fieldShape(R, count, reserveDistinct), passA, passB };
  return { result, episodesRun, loadedSnapshots };
}

const pct = x => `${(100 * x).toFixed(1)}%`;

function reportR({ result, episodesRun, loadedSnapshots }, shared) {
  const { R, reserveCount, pfspCount, passA, passB } = result;
  const snap = passA.botBreakdown.find(b => b.base === 'snapshot');
  console.log(
    `\n══ R=${R}  (reserve ${reserveCount} baseline + ${pfspCount} snapshot seats, ${shared.count} opponents) ══`
  );
  const coldBook = shared.workers > 1 ? ' [cold-book: per-worker, see 1-worker pass]' : '';
  console.log(
    `  PASS A (learner-rel, terminateOnElim:true — trainer/budget regime):` +
      `\n    throughput:  ${fmtInt(passA.stepsPerSec)} learner-steps/s · ${passA.gamesPerSec.toFixed(1)} games/s` +
      `  (${shared.workers} worker${shared.workers === 1 ? '' : 's'}, ${episodesRun} games, steady ${passA.throughputSec.toFixed(1)}s / wall ${passA.wallSec.toFixed(1)}s incl. cold start)` +
      `\n    budget:      12h → ${fmtM(passA.steps12h)} env-steps  →  ${passA.verdict}` +
      `\n    decisiveRate (league.stats): ${pct(passA.decisiveRate)}${coldBook}` +
      `  (decisive ${passA.decisiveGames} / truncated ${passA.truncatedGames}` +
      `, noSeatBeat ${passA.noSeatBeatGames})` +
      `\n    per episode: ${passA.decisionsPerGame.toFixed(1)} decisions · ${passA.turnsPerGame.toFixed(1)} turns` +
      `  · learner win ${passA.learnerWinPct.toFixed(1)}% / elim ${passA.learnerElimPct.toFixed(1)}%` +
      `\n    numEdges:    p50 ${passA.numEdges.p50} · p90 ${passA.numEdges.p90} · p99 ${passA.numEdges.p99} · p100 ${passA.numEdges.p100}` +
      ` → MAX_EDGES ${passA.recMaxEdges}${passA.overflow ? ` ⚠ ${passA.overflow} overflow` : ''}` +
      `\n    snapshot per-move: ${snap ? `${snap.avgMs.toFixed(3)}ms (${fmtInt(snap.calls)} calls)` : 'n/a'}` +
      `  · pool ${passA.poolSize} loaded ${loadedSnapshots} book ${passA.bookSize}`
  );
  console.log(
    `  PASS B (global / D-15 turtle, terminateOnElim:false): decisiveRate ${pct(passB.globalDecisiveRate)}` +
      `  (winner≠null in ${Math.round(passB.globalDecisiveRate * passB.episodesRun)}/${passB.episodesRun} full games, maxTurns ${shared.maxTurns})`
  );
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const players = numArg(opts, 'players', 7);
  const count = players - 1;
  if (!Number.isInteger(count) || count <= 0) {
    throw new Error(`--players ${players} → count ${count}; need players ≥ 2.`);
  }
  const learner = opts.learner ?? 'policy';
  if (!['random', 'stop', 'policy'].includes(learner)) {
    throw new Error(`--learner must be random|stop|policy, got "${learner}".`);
  }
  const learnerPolicySource = opts['learner-policy'] ?? 'ppo';
  if (!['ppo', 'bc'].includes(learnerPolicySource)) {
    throw new Error(`--learner-policy must be ppo|bc, got "${learnerPolicySource}".`);
  }

  const shared = {
    opponents: opts.opponents ?? DEFAULT_OPPONENTS,
    count,
    learner,
    learnerPolicySource,
    learnerSeat: numArg(opts, 'learner-seat', 0),
    maxAreas: numArg(opts, 'max-areas', PPO_POLICY.config.maxAreas),
    maxTurns: numArg(opts, 'max-turns', DEFAULT_MAX_TURNS),
    poolCap: numArg(opts, 'pool-cap', 40),
    pfspEpsilon: numArg(opts, 'pfsp-epsilon', 0.05),
    pfspK: numArg(opts, 'pfsp-k', 2),
    episodes: numArg(opts, 'episodes', 200),
    globalEpisodes: numArg(opts, 'global-episodes', 100),
    workers: numArg(opts, 'workers', 1),
    seedBase: numArg(opts, 'seed-base', 1),
  };
  shared.reserveDistinct = reserveDistinctCount(shared.opponents);

  const rValues = parseRSweep(opts, numArg(opts, 'reserve-baselines', 3));
  const poolSize = numArg(opts, 'pool-size', 8);
  const specs = buildProxySpecs({ poolSize, mix: opts['snapshot-mix'] });
  shared.poolSize = specs.length; // the expected loaded-snapshot count the shard guard asserts
  assertPoolCapFitsPool(shared.poolCap, shared.poolSize); // no-eviction premise — fail loud, not silently shrink

  // Scratch dir for the proxy manifest + re-export shims (cleaned on exit).
  const scratchDir = opts['snapshot-dir'] ?? join(os.tmpdir(), `dwjs-b5-${process.pid}`);
  const manifestPath = buildSnapshotManifest(scratchDir, { specs });

  /*
   * The stand-in-field warning goes to STDERR unconditionally: the budget-locking shodan run uses
   * --json, so a stdout-only warning would be suppressed in exactly the mode where it matters most.
   * stderr never pollutes the stdout JSON artifact. ([B5 review should-fix])
   */
  if (shared.opponents === DEFAULT_OPPONENTS) {
    process.stderr.write(
      '[ppo-league-probe] ⚠ using the D-23 stand-in --opponents CSV; confirm the REAL shodan ' +
        'launch CSV before locking the budget.\n'
    );
  }
  if (shared.workers > 1) {
    process.stderr.write(
      '[ppo-league-probe] note: --workers>1 gives the multi-worker THROUGHPUT target but a ' +
        'cold-book (per-worker) decisiveRate; take the budget-locking decisiveRate from a 1-worker ' +
        'confirmation pass (the env-server warms one shared book).\n'
    );
  }

  if (!opts.json) {
    console.log(
      `PPO league probe (B5) · opponents=${shared.opponents}` +
        `\n  players=${players} (count=${count}) · learner=${learner}${learner === 'policy' ? `(${learnerPolicySource})` : ''}` +
        ` · workers=${shared.workers} · episodes A=${shared.episodes}/B=${shared.globalEpisodes}` +
        `\n  pool=${specs.length} snapshots (${opts['snapshot-mix'] ?? 'even ppo/bc'}) · poolCap=${shared.poolCap}` +
        ` · ε=${shared.pfspEpsilon} k=${shared.pfspK} · maxAreas=${shared.maxAreas} maxTurns=${shared.maxTurns}` +
        `\n  reserve baselines available (distinct, non-ai_bc): ${shared.reserveDistinct}` +
        ` — R ≥ ${shared.reserveDistinct} all collapse to ${count - shared.reserveDistinct} PFSP seats` +
        `\n  R-sweep: ${rValues.join(', ')}`
    );
  }

  const results = [];
  try {
    for (const R of rValues) {
      const run = await runForR({ R, manifestPath, shared });
      if (opts.json) results.push(run.result);
      else reportR(run, shared);
    }
  } finally {
    if (!opts['snapshot-dir']) rmSync(scratchDir, { recursive: true, force: true });
  }

  if (opts.json) {
    console.log(
      JSON.stringify(
        {
          config: {
            opponents: shared.opponents,
            players,
            count,
            learner,
            learnerPolicySource,
            workers: shared.workers,
            episodes: shared.episodes,
            globalEpisodes: shared.globalEpisodes,
            poolSize: specs.length,
            poolCap: shared.poolCap,
            pfspEpsilon: shared.pfspEpsilon,
            pfspK: shared.pfspK,
            maxAreas: shared.maxAreas,
            maxTurns: shared.maxTurns,
            reserveDistinct: shared.reserveDistinct,
            seedBase: shared.seedBase,
          },
          cores: os.cpus().length,
          results,
        },
        null,
        2
      )
    );
  } else {
    console.log(
      '\nNOTE: local numbers do not lock the budget — re-run on shodan (real core count) per D-20.' +
        '\n      Throughput is the steady-state per-shard rate (cold start excluded); budget locks against' +
        '\n      the chosen R: smallest GREEN PASS-A with a healthy PASS-B global decisiveRate.' +
        '\n      Take the decisiveRate from a 1-worker pass (multi-worker is a cold per-worker book).'
    );
  }
}

/*
 * `isEntryPoint` lets the unit test import `parseArgs`/`numArg`/`parseRSweep` without running the
 * probe (mirrors ppo-env-server.mjs). `pathToFileURL` normalises argv[1] for a cross-platform compare.
 */
const isEntryPoint =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isEntryPoint) {
  main().catch(err => {
    process.stderr.write(`[ppo-league-probe] fatal: ${err.stack || err.message}\n`);
    process.exitCode = 1;
  });
}
