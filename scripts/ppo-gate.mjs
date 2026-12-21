#!/usr/bin/env node

// npm run ppo:gate -- --weights model.weights.js --fixture model.fixture.json --name Trial
// Both candidate and optional --bar Name=weights.js must pass the Python parity fixtures.
import { existsSync } from 'node:fs';

import { runMatch } from '../src/arena/matchRunner.js';
import { reportBotErrors } from '../src/arena/botErrorReport.js';
import { BUILT_IN_BOTS } from '../src/arena/builtInBots.js';
import { makeBC } from '../src/ai/ai_bc.js';
import { cliArgs, integerArg, printTable } from './lib/cli-args.mjs';
import { loadExportedPolicy, siblingFixturePath } from './lib/load-bc-policy.mjs';
import { mean, meanCi } from './lib/stats.mjs';
import {
  DEFAULT_CANDIDATE_NAME,
  LOOKAHEAD_PIN,
  buildGateField,
  classifyGate,
  missingWeightsHelp,
  pairedDelta,
  runGateSweep,
  sweepPlan,
  verdictLine,
} from './lib/ppo-gate-core.mjs';

const args = cliArgs([
  'weights',
  'fixture',
  'name',
  'bar',
  'bar-fixture',
  'stop-bias',
  'runs',
  'games',
  'seedbase',
]);

const DEFAULT_WEIGHTS = 'src/ai/ppoPolicyWeights.js';
const DEFAULT_FIXTURE = 'tests/fixtures/bc/ppoForwardCases.json';

const weightsPath = args.weights ?? DEFAULT_WEIGHTS;
const defaultFixture =
  weightsPath === DEFAULT_WEIGHTS ? DEFAULT_FIXTURE : siblingFixturePath(weightsPath);
const fixturePath = args.fixture ?? defaultFixture;

// The shipped PPO already occupies a reference seat, even in a calibration run.
const candidateName = args.name ?? DEFAULT_CANDIDATE_NAME;
const barArg = args.bar ?? 'Lookahead';
const barEq = barArg.indexOf('=');
const barName = barEq === -1 ? barArg : barArg.slice(0, barEq);
const barWeightsPath = barEq === -1 ? null : barArg.slice(barEq + 1);
if (barEq !== -1 && (!barName || !barWeightsPath)) {
  throw new Error(`--bar spec "${barArg}" must be Name=path/to/foo.weights.js`);
}
const barFixturePath =
  args['bar-fixture'] ?? (barWeightsPath ? siblingFixturePath(barWeightsPath) : null);
const stopBias = Number(args['stop-bias'] ?? 0);
const runCount = integerArg(args, 'runs', 20, 2);
const gamesPerRun = integerArg(args, 'games', 150);
const seedBase = integerArg(args, 'seedbase', 0, Number.MIN_SAFE_INTEGER);
if (!Number.isFinite(stopBias)) throw new Error('--stop-bias must be a number');

if (!existsSync(weightsPath)) {
  console.error(missingWeightsHelp(weightsPath));
  process.exit(1);
}

// --- Load + parity-check the candidate policy -----------------------------------
let policy;
let parity;
let params;
try {
  ({ policy, parity, params } = await loadExportedPolicy({
    weightsPath,
    fixturePath,
    label: candidateName,
  }));
} catch (err) {
  console.error(`\nGate aborted: ${err.message}`);
  process.exit(1);
}

// --- Load + parity-check the bar policy, when --bar is a Name=weights.js spec ----
let barFn;
let barLabel = barName === 'Lookahead' ? `Lookahead@${LOOKAHEAD_PIN}` : barName;
if (barWeightsPath) {
  try {
    const bar = await loadExportedPolicy({
      weightsPath: barWeightsPath,
      fixturePath: barFixturePath,
      label: barName,
    });
    barFn = makeBC({ policy: bar.policy });
    barLabel = `${barName}=${barWeightsPath} (${bar.params.toLocaleString()} params, parity ${bar.parity.toExponential(1)})`;
  } catch (err) {
    console.error(`\nGate aborted: ${err.message}`);
    process.exit(1);
  }
}

// --- Build the field: makeBC({ policy }) is exactly the in-browser registration --
const counter = { stops: 0, decisions: 0 };
const candidateFn = makeBC({
  policy,
  stopBias,
  onDecision: stopped => {
    counter.decisions++;
    if (stopped) counter.stops++;
  },
});
const field = buildGateField(BUILT_IN_BOTS, candidateFn, candidateName, barName, barFn);

const N = field.length;
const { seedsPerRun, gamesPerRunActual } = sweepPlan(N, gamesPerRun);

console.log(
  `Phase-3 gate: ${candidateName} vs ${barLabel} — ` +
    `${runCount} runs x ${seedsPerRun} seeds x ${N} seat rotations ` +
    `(${runCount * gamesPerRunActual} games total)`
);
console.log(
  `Weights: ${weightsPath}  (${params.toLocaleString()} params, parity ${parity.toExponential(1)})`
);
console.log(`Fixture: ${fixturePath}`);
console.log(`Field (${N}): ${field.map(b => b.name).join(', ')}`);
console.log(`stopBias=${stopBias}  judging on WIN% (paired, seat-fair), not ELO\n`);

// --- Run the sweep (seat-counterbalanced) ---------------------------------------
const startTime = Date.now();

let sweep;
try {
  sweep = await runGateSweep({
    field,
    matchFn: runMatch,
    runs: runCount,
    gamesPerRun,
    seedBase,
    tallyNames: [candidateName, barName],
    onRunComplete: (done, total) => process.stdout.write(`\rRuns: ${done}/${total}`),
    onMatchError: ({ seed, rotation, error }) =>
      console.error(`\n[gate] match failed (seed ${seed}, rot ${rotation}): ${error.message}`),
  });
} catch (err) {
  console.error(`\nGate aborted: ${err.message}`);
  process.exit(1);
}

const { failedGames } = sweep;
const candWin = sweep.perRun[candidateName].winPct;
const barWin = sweep.perRun[barName].winPct;
const candAtkWin = sweep.perRun[candidateName].attackWinRate;

const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
console.log(`\n\nCompleted in ${elapsed}s${failedGames ? ` (${failedGames} games failed)` : ''}\n`);

reportBotErrors(
  [candidateName, barName].map(name => ({ name, ...sweep.errorTotals[name] })),
  { label: '[gate]' }
);

// --- Report ----------------------------------------------------------------------
const cw = meanCi(candWin);
const bw = meanCi(barWin);
const delta = pairedDelta(candWin, barWin);
const verdict = classifyGate(delta);
const stopPct =
  counter.decisions > 0 ? ((counter.stops / counter.decisions) * 100).toFixed(1) : '—';

const rows = [
  ['Metric', 'Value'],
  [`${candidateName} win% (95% CI)`, `${cw.mean.toFixed(1)} ± ${cw.ci.toFixed(1)}`],
  [`${barName} win% (95% CI)`, `${bw.mean.toFixed(1)} ± ${bw.ci.toFixed(1)}`],
  [
    'Paired Δ win% (cand − bar)',
    `${delta.mean >= 0 ? '+' : ''}${delta.mean.toFixed(1)} ± ${delta.ci.toFixed(1)}  [${delta.lo.toFixed(1)}, ${delta.hi.toFixed(1)}]`,
  ],
  [`${candidateName} STOP%`, stopPct],
  [`${candidateName} attack-win%`, (mean(candAtkWin) * 100).toFixed(1)],
];
printTable(rows);

console.log(`\n${verdictLine(verdict, delta)}`);
console.log(
  `\nGate = BEAT only — the paired Δwin% 95% CI strictly above 0 (a conservative one-sided ` +
    `test at α≈0.025). Bar = ${barLabel}. A small true edge needs more --runs to clear the CI.`
);
