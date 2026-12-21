#!/usr/bin/env node
// Compare STOP penalties on identical seed blocks against Lookahead.
// npm run arena:bc-stopbias -- --runs 20 --games 150 --bias 0,0.5,1,2,3,4
import { runArena } from '../src/arena/arenaRunner.js';
import { BUILT_IN_BOTS } from '../src/arena/builtInBots.js';
import { makeBC } from '../src/ai/ai_bc.js';
import { cliArgs, integerArg, printTable } from './lib/cli-args.mjs';
import { mean, meanCi } from './lib/stats.mjs';
import { gateOpponents } from './lib/ppo-gate-core.mjs';

// --- Parse CLI args ---

const args = cliArgs(['runs', 'games', 'seedbase', 'bias']);

const runCount = integerArg(args, 'runs', 20, 2);
const gamesPerRun = integerArg(args, 'games', 150);
const seedBase = integerArg(args, 'seedbase', 0, 0);

const biases = (args.bias ?? '0,0.5,1,2,3,4').split(',').map(s => Number(s.trim()));
if (biases.length === 0 || biases.some(b => !Number.isFinite(b))) {
  console.error('Invalid --bias value. Comma-separated finite numbers, e.g. --bias 0,0.5,1,2,3,4');
  process.exit(1);
}

const baseField = gateOpponents(BUILT_IN_BOTS);
const YARDSTICK = 'Lookahead';
if (!baseField.some(b => b.name === YARDSTICK)) {
  console.error(`Reference bot "${YARDSTICK}" is not in BUILT_IN_BOTS — cannot anchor the sweep.`);
  process.exit(1);
}

const STRIDE = Math.max(1_000_000, gamesPerRun * 1000);

console.log(
  `BC STOP-bias sweep: ${biases.length} bias values x ${runCount} runs x ${gamesPerRun} games ` +
    `(${biases.length * runCount * gamesPerRun} games total)`
);
console.log(`Field (${baseField.length + 1}): ${baseField.map(b => b.name).join(', ')}, BC<bias>`);
console.log(
  `Yardstick: ${YARDSTICK}.  STOP-rate target ≈ 45% (teacher); the untuned clone sits at ~71%.\n`
);

const startTime = Date.now();
const rows = [];

for (const bias of biases) {
  // Count all decisions across runs at this bias, including voluntary stops.
  const counter = { stops: 0, decisions: 0 };
  const bcFn = makeBC({
    stopBias: bias,
    onDecision: stopped => {
      counter.decisions++;
      if (stopped) counter.stops++;
    },
  });
  const field = [...baseField, { name: 'BC', fn: bcFn }];

  const bcWin = [];
  const lookWin = [];
  const bcElo = [];
  const bcPlace = [];
  const bcAtk = [];
  const bcAtkWin = [];

  for (let run = 0; run < runCount; run++) {
    let result;
    try {
      result = runArena({
        recordHistory: false,
        retainMatches: false,
        bots: field,
        gameCount: gamesPerRun,
        baseSeed: (seedBase + run) * STRIDE + 1,
      });
    } catch (err) {
      console.error(`\nSweep failed (bias ${bias}, run ${run + 1}):`);
      console.error(err); // full stack + cause, not just .message
      if (rows.length) {
        console.error('\nCompleted rows before the failure:');
        console.table(rows);
      }
      process.exit(1);
    }

    // A failed game must never look like a loss by the policy.
    if (result.aborted || result.failedGames > 0) {
      console.error(
        `\nSweep run degraded (bias ${bias}, run ${run + 1}): ${result.failedGames} game(s) ` +
          `failed, aborted=${result.aborted}. Refusing to average a partial run into the diagnostic.`
      );
      process.exit(1);
    }

    const bc = result.bots.find(b => b.name === 'BC');
    const look = result.bots.find(b => b.name === YARDSTICK);
    if (bc.gamesPlayed !== gamesPerRun || look.gamesPlayed !== gamesPerRun) {
      console.error(
        `\nUnexpected gamesPlayed (bias ${bias}, run ${run + 1}): BC=${bc.gamesPlayed}, ` +
          `${YARDSTICK}=${look.gamesPlayed}, expected ${gamesPerRun}.`
      );
      process.exit(1);
    }
    bcWin.push((bc.wins / bc.gamesPlayed) * 100);
    lookWin.push((look.wins / look.gamesPlayed) * 100);
    bcElo.push(bc.elo);
    bcPlace.push(bc.avgPlacement);
    bcAtk.push(bc.avgAttacks);
    bcAtkWin.push(bc.attackWinRate);

    process.stdout.write(`\r[bias ${bias}] run ${run + 1}/${runCount}        `);
  }

  const w = meanCi(bcWin);
  const lw = meanCi(lookWin);
  rows.push({
    bias,
    bcWin: `${w.mean.toFixed(1)} ± ${w.ci.toFixed(1)}`,
    stopPct: counter.decisions > 0 ? ((counter.stops / counter.decisions) * 100).toFixed(1) : '—',
    bcElo: String(Math.round(mean(bcElo))),
    bcPlace: mean(bcPlace).toFixed(2),
    bcAtk: mean(bcAtk).toFixed(1),
    bcAtkWin: (mean(bcAtkWin) * 100).toFixed(1),
    lookWin: `${lw.mean.toFixed(1)} ± ${lw.ci.toFixed(1)}`,
  });
}

const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
console.log(`\n\nCompleted in ${elapsed}s\n`);

// --- Print results table ---

const header = [
  'stopBias',
  'BC win% (CI)',
  'BC STOP%',
  'BC ELO',
  'BC place',
  'BC atk/g',
  'BC atk-win%',
  `${YARDSTICK} win% (CI)`,
];
printTable([header, ...rows.map(r => Object.values(r).map(String))]);

console.log(
  `\nRead: a bias that lifts BC win% off ~0 while its STOP% falls toward ~45% ⇒ STOP-threshold\n` +
    `miscalibration (green-light the retrain, target that STOP%). If win% stays ~0 while atk/g\n` +
    `climbs and atk-win% drops ⇒ aggression just turns suicidal — escalate instead of retraining.`
);
