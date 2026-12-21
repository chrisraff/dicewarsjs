#!/usr/bin/env node
// npm run arena:ml -- --bots BC,PPO,Conqueror,Blitz,Survivor --runs 25 --seeds 24
// Use --run-start for disjoint shards. Report paired deltas and CIs over runs.
import { writeFileSync } from 'node:fs';

import { DEFAULT_MAX_TURNS, runMatch } from '../src/arena/matchRunner.js';
import { BUILT_IN_BOTS } from '../src/arena/builtInBots.js';
import { reportBotErrors } from '../src/arena/botErrorReport.js';
import { pairedDelta, runGateSweep } from './lib/ppo-gate-core.mjs';
import { meanCi } from './lib/stats.mjs';
import { cliArgs, integerArg, printTable } from './lib/cli-args.mjs';

const args = cliArgs(['bots', 'runs', 'seeds', 'run-start', 'max-turns', 'out', 'label']);

const botsArg = args.bots ?? 'BC,PPO,Conqueror,Blitz,Survivor';
const runCount = integerArg(args, 'runs', 25, 2);
const seedsPerRun = integerArg(args, 'seeds', 24);
const runStart = integerArg(args, 'run-start', 0, 0);
const maxTurns = integerArg(args, 'max-turns', DEFAULT_MAX_TURNS);
const outPath = args.out ?? null;
const label = args.label ?? 'ml-rr';

const names = botsArg
  .split(',')
  .map(s => s.trim())
  .filter(Boolean);
if (new Set(names).size !== names.length) {
  console.error(`Duplicate bot name(s) in --bots "${botsArg}". Each bot may appear once.`);
  process.exit(1);
}
const field = names.map(n => {
  const b = BUILT_IN_BOTS.find(x => x.name === n);
  if (!b) {
    console.error(`Unknown bot "${n}". Available: ${BUILT_IN_BOTS.map(x => x.name).join(', ')}`);
    process.exit(1);
  }
  return { name: b.name, fn: b.fn };
});

const N = field.length;
if (N < 2) {
  console.error('Need at least 2 bots for a round-robin.');
  process.exit(1);
}

const fairShare = 100 / N;
const startTime = Date.now();
let sweep;
try {
  sweep = await runGateSweep({
    field,
    runs: runCount,
    gamesPerRun: seedsPerRun * N,
    seedBase: runStart,
    tallyNames: names,
    matchFn: opts => runMatch({ ...opts, maxTurns }),
    onMatchError: ({ seed, rotation, error }) =>
      console.error(`\n[${label}] match failed (seed ${seed}, rot ${rotation}): ${error.message}`),
    onRunComplete: n => process.stderr.write(`\r[${label}] runs ${n}/${runCount}`),
  });
} catch (err) {
  console.error(`\n[${label}] aborted: ${err.message}`);
  process.exit(1);
}

const {
  games: completedGames,
  failedGames: failed,
  totalTurns,
  stalemates,
  errorTotals: botErr,
  perRun,
} = sweep;
const metric = key => Object.fromEntries(names.map(n => [n, perRun[n][key]]));
const winPct = metric('winPct');
const avgPlace = metric('avgPlacement');
const top2Pct = metric('top2Pct');
const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);

const summary = field
  .map(b => ({
    name: b.name,
    win: meanCi(winPct[b.name]),
    place: meanCi(avgPlace[b.name]),
    top2: meanCi(top2Pct[b.name]),
  }))
  .sort((a, b) => b.win.mean - a.win.mean);

const pairs = [];
for (let i = 0; i < N; i++) {
  for (let j = i + 1; j < N; j++) {
    const a = field[i].name;
    const b = field[j].name;
    const d = pairedDelta(winPct[a], winPct[b]);
    const sig = d.lo > 0 || d.hi < 0; // 95% CI excludes 0
    pairs.push({ a, b, ...d, sig });
  }
}
pairs.sort((x, y) => Math.abs(y.mean) - Math.abs(x.mean));

console.error(''); // finish the progress line
console.log(
  `\nML round-robin [${label}] — seat-fair FFA, ${N} bots: ${field.map(b => b.name).join(', ')}`
);
console.log(
  `${runCount} runs x ${seedsPerRun} seeds x ${N} rotations = ${runCount * seedsPerRun * N} games ` +
    `(${completedGames} completed${failed ? `, ${failed} failed` : ''}` +
    `${stalemates ? `, ${stalemates} stalemate` : ''}) in ${elapsed}s, ` +
    `avg ${(totalTurns / Math.max(1, completedGames)).toFixed(0)} turns/game`
);
console.log(`Fair-share win% = ${fairShare.toFixed(1)}%  ·  judging on WIN% first (seat-fair)\n`);

const header = ['Rank', 'Bot', 'Win% (95% CI)', 'AvgPlace (95% CI)', 'Top2% (95% CI)'];
const rows = summary.map((r, i) => [
  String(i + 1),
  r.name,
  `${r.win.mean.toFixed(1)} ± ${r.win.ci.toFixed(1)}`,
  `${r.place.mean.toFixed(2)} ± ${r.place.ci.toFixed(2)}`,
  `${r.top2.mean.toFixed(1)} ± ${r.top2.ci.toFixed(1)}`,
]);
printTable([header, ...rows]);

console.log(`\nPairwise paired Δ win% (row − col; SIG = 95% CI excludes 0):`);
for (const p of pairs) {
  const d = `${p.mean >= 0 ? '+' : ''}${p.mean.toFixed(1)} ± ${p.ci.toFixed(1)} pp`;
  const flag = p.sig ? 'SIG' : '~ns';
  console.log(`  ${flag}  ${p.a} − ${p.b}: ${d}  [${p.lo.toFixed(1)}, ${p.hi.toFixed(1)}]`);
}

reportBotErrors(
  field.map(b => ({ name: b.name, ...botErr[b.name] })),
  { label: `[${label}]` }
);

if (outPath) {
  const payload = {
    label,
    field: names,
    config: { runCount, seedsPerRun, runStart, N, maxTurns, gamesPerRun: seedsPerRun * N },
    completedGames,
    failed,
    stalemates,
    botErrors: botErr,
    avgTurns: +(totalTurns / Math.max(1, completedGames)).toFixed(1),
    perRun: { winPct, avgPlace, top2Pct },
    summary: summary.map(r => ({
      name: r.name,
      winMean: r.win.mean,
      winCi: r.win.ci,
      placeMean: r.place.mean,
      placeCi: r.place.ci,
      top2Mean: r.top2.mean,
      top2Ci: r.top2.ci,
    })),
    pairs,
  };
  try {
    writeFileSync(outPath, JSON.stringify(payload, null, 2));
    console.log(`\nWrote ${outPath}`);
  } catch (err) {
    // Don't lose a long sweep to a bad path/permission at the finish line — say why, then
    // dump the payload to stdout as a fallback so the run's data is still recoverable.
    console.error(
      `\nFailed to write --out "${outPath}": ${err.message}\nPayload follows on stdout:`
    );
    console.log(JSON.stringify(payload));
    process.exit(1);
  }
}
