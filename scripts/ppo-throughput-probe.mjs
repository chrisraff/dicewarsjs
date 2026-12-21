/**
 * Measure learner decisions per second and size the MaskablePPO action pad
 * from the observed attack count plus STOP. Runs a stub learner directly in
 * the Node environment, excluding GPU inference and wire overhead (D-19).
 *
 * Usage:
 *   node scripts/ppo-throughput-probe.mjs            # default matrix: worst-case + realistic
 *   node scripts/ppo-throughput-probe.mjs --opponents=7xLookahead --workers=6 --episodes=300
 *   node scripts/ppo-throughput-probe.mjs --learner=stop --json
 *
 * Flags: --opponents (a `selfplay` field string, e.g. `7xLookahead` or
 * `Lookahead,Strategist,Expectimax,4xBC`; omit to run both named leagues), --learner=random|stop,
 * --episodes (TOTAL, sharded across workers), --workers (default 1), --seed-base (default 1),
 * --learner-seat (default 0), --max-turns (default DEFAULT_MAX_TURNS), --max-areas (default BC maxAreas),
 * --json.
 *
 * @module scripts/ppo-throughput-probe
 */

import os from 'node:os';
import { numArg, parseFlags } from './lib/cli-args.mjs';
import { resolveBotsByName } from './lib/selfplay-core.mjs';
import { runProbeShard, mergeShards, projectBudget } from './lib/ppo-probe-core.mjs';
import {
  REALISTIC_FIELD,
  MAX_EDGES_CAP,
  fmtInt,
  fmtM,
  probeSeats,
  probeMetrics,
  runEpisodeShards,
} from './lib/ppo-probe-runner.mjs';
import { BC_POLICY } from '../src/ai/bcPolicyWeights.js';
import { DEFAULT_MAX_TURNS } from '../src/arena/matchRunner.js';

const WORKER_URL = new URL('./lib/ppo-probe-worker.mjs', import.meta.url);

const NAMED_LEAGUES = [
  { key: 'worst', label: 'worst-case (7×Lookahead)', opponents: '7xLookahead' },
  {
    key: 'realistic',
    label: 'realistic (Lookahead, Strategist, Expectimax, 4×BC)',
    opponents: REALISTIC_FIELD,
  },
];

const KNOWN_FLAGS = new Set([
  'opponents',
  'learner',
  'episodes',
  'workers',
  'seed-base',
  'learner-seat',
  'max-turns',
  'max-areas',
  'json',
]);

async function runLeague(opponents, cfg) {
  const seatNames = probeSeats(opponents, cfg.learnerSeat);
  // Resolve functions locally only for the main-thread case. Worker messages
  // carry names, since bot functions cannot be structured-cloned.
  const field = cfg.workers <= 1 ? { seats: resolveBotsByName(seatNames) } : { seatNames };
  const { shards, wallMs } = await runEpisodeShards(
    { ...cfg, ...field },
    runProbeShard,
    WORKER_URL
  );
  const wallSec = wallMs / 1000;
  const merged = mergeShards(shards);
  return {
    label: opponents,
    playerCount: seatNames.length + 1,
    wallSec,
    episodesRun: merged.episodesRun,
    ...probeMetrics(merged, wallSec),
  };
}

function reportLeague(name, r, cfg) {
  console.log(`\n── ${name} ──  [${r.label}, ${r.playerCount}-FFA]`);
  console.log(
    `  throughput:   ${fmtInt(r.stepsPerSec)} learner-steps/s  ·  ${r.gamesPerSec.toFixed(1)} games/s` +
      `  (${cfg.workers} worker${cfg.workers === 1 ? '' : 's'}, ${r.episodesRun} games, ${r.wallSec.toFixed(1)}s)`
  );
  console.log(
    `  per episode:  ${r.decisionsPerGame.toFixed(1)} learner decisions  ·  ${r.turnsPerGame.toFixed(1)} turns to terminal` +
      `  ·  learner win ${r.learnerWinPct.toFixed(1)}% / eliminated ${r.learnerElimPct.toFixed(1)}% (${cfg.learner} stub)`
  );
  const o = r.overflow ? `  ⚠ ${r.overflow} decisions ≥ ${MAX_EDGES_CAP} (p100 is a floor)` : '';
  console.log(
    `  numEdges:     p50 ${r.numEdges.p50} · p90 ${r.numEdges.p90} · p99 ${r.numEdges.p99} · p100 ${r.numEdges.p100} · ` +
      `mean ${r.numEdges.mean.toFixed(1)}  →  MAX_EDGES ${r.recMaxEdges}${o}`
  );
  const top = r.botBreakdown
    .map(b => `${b.base} ${b.avgMs.toFixed(3)}ms`)
    .slice(0, 5)
    .join(' · ');
  console.log(`  per-move avg: ${top}`);
}

function reportProjection(budget, cfg) {
  console.log(`\n── projection & go/no-go (budget league: ${budget.label}) ──`);
  const perCore = budget.stepsPerSec / Math.max(1, cfg.workers);
  console.log(
    `  this machine: ${fmtInt(budget.stepsPerSec)} steps/s aggregate over ${cfg.workers} worker(s)` +
      `  ·  ~${fmtInt(perCore)} steps/s/core  (${os.cpus().length} cores present)`
  );
  const hours = [6, 12, 24, 48];
  const proj = hours.map(h => `${h}h ${fmtM(budget.stepsPerSec * h * 3600)}`).join(' · ');
  console.log(`  env-steps @ this machine's aggregate rate:  ${proj}`);
  console.log(`  shodan estimate:  ~${fmtInt(perCore)} steps/s/core × (shodan cores)`);

  const { steps12h, verdict: grade } = projectBudget(budget.stepsPerSec);
  let verdict;
  if (grade === 'GREEN')
    verdict = `GREEN — a ~12h unit yields ${fmtM(steps12h)} env-steps (≳1–2M); build steps 4–7.`;
  else if (grade === 'YELLOW')
    verdict = `YELLOW — ~12h yields ${fmtM(steps12h)} env-steps (< 1–2M). Mitigate: fewer Lookahead seats / more cheap snapshots, or more cores; re-probe.`;
  else
    verdict = `RED — ~12h yields only ${fmtM(steps12h)} env-steps. In-process opponent cost may be prohibitive; rethink before Python.`;
  console.log(`  FAIL-FAST (~12h first unit):  ${verdict}`);
  console.log(
    `  NOTE: local number — re-run on shodan (training CPU + real core count) before locking the budget.`
  );
}

async function main() {
  const opts = parseFlags(process.argv.slice(2), KNOWN_FLAGS, { allowBare: true });
  const cfg = {
    learner: opts.learner ?? 'random',
    episodes: numArg(opts, 'episodes', 300),
    workers: numArg(opts, 'workers', 1),
    seedBase: numArg(opts, 'seed-base', 1),
    learnerSeat: numArg(opts, 'learner-seat', 0),
    maxTurns: numArg(opts, 'max-turns', DEFAULT_MAX_TURNS),
    maxAreas: numArg(opts, 'max-areas', BC_POLICY.config.maxAreas),
  };
  if (cfg.learner !== 'random' && cfg.learner !== 'stop') {
    throw new Error(`--learner must be random|stop, got "${cfg.learner}".`);
  }

  const leagues = opts.opponents
    ? [{ key: 'custom', label: 'custom', opponents: opts.opponents }]
    : NAMED_LEAGUES;

  if (!opts.json) {
    console.log(
      `PPO throughput probe · learner=${cfg.learner} · episodes=${cfg.episodes} · ` +
        `workers=${cfg.workers} · maxAreas=${cfg.maxAreas} · maxTurns=${cfg.maxTurns}`
    );
  }

  const results = [];
  for (const league of leagues) {
    const r = await runLeague(league.opponents, cfg);
    results.push({ ...league, ...r });
    if (!opts.json) reportLeague(league.label, r, cfg);
  }

  const budget = results.find(r => r.key === 'realistic') ?? results[results.length - 1];
  if (!opts.json) {
    reportProjection(budget, cfg);
  } else {
    const perCore = budget.stepsPerSec / Math.max(1, cfg.workers);
    console.log(
      JSON.stringify(
        {
          config: cfg,
          cores: os.cpus().length,
          leagues: results.map(r => ({
            key: r.key,
            opponents: r.opponents,
            playerCount: r.playerCount,
            stepsPerSec: r.stepsPerSec,
            gamesPerSec: r.gamesPerSec,
            decisionsPerGame: r.decisionsPerGame,
            learnerWinPct: r.learnerWinPct,
            numEdges: r.numEdges,
            recMaxEdges: r.recMaxEdges,
            overflow: r.overflow,
            botBreakdown: r.botBreakdown,
          })),
          budget: {
            league: budget.key,
            stepsPerSec: budget.stepsPerSec,
            perCoreStepsPerSec: perCore,
            steps12h: projectBudget(budget.stepsPerSec).steps12h,
          },
        },
        null,
        2
      )
    );
  }
}

main().catch(err => {
  process.stderr.write(`[ppo-throughput-probe] fatal: ${err.stack || err.message}\n`);
  process.exitCode = 1;
});
