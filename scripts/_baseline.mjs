#!/usr/bin/env node
// Evaluate Expectimax on identical maps at every seat, then in alternating 1v1 games.
// node scripts/_baseline.mjs --runs 20 --seeds 40 --vs Lookahead --cand '{"baseThreshold":1.2}'
import { cliArgs, integerArg } from './lib/cli-args.mjs';
import { meanCi, signTest } from './lib/stats.mjs';
import { rotatedField } from './lib/ppo-gate-core.mjs';
import { runMatch } from '../src/arena/matchRunner.js';
import { BUILT_IN_BOTS } from '../src/arena/builtInBots.js';
import { updateEloRatings, DEFAULT_RATING } from '../src/arena/elo.js';
import { makeExpectimax } from '../src/ai/ai_expectimax.js';
import { adaptLegacyBot } from '../src/arena/legacyBotAdapter.js';

const EX = 'Expectimax';

const args = cliArgs(['cand', 'vs', 'runs', 'seeds', 'seedbase', 'h2h']);
const candArg = args.cand;
let candCfg = null;
if (candArg) {
  try {
    candCfg = JSON.parse(candArg);
  } catch (e) {
    throw new Error(`--cand must be valid JSON (got ${candArg}): ${e.message}`);
  }
}
const field = BUILT_IN_BOTS.map(b =>
  candCfg && b.name === EX
    ? { name: EX, fn: adaptLegacyBot(makeExpectimax(candCfg), EX) }
    : { name: b.name, fn: b.fn }
);
const N = field.length;
const ST = args.vs ?? 'Lookahead';
if (!field.some(b => b.name === ST)) {
  throw new Error(`--vs must name a built-in bot (got "${ST}")`);
}
if (ST === EX) {
  throw new Error(`--vs cannot be "${EX}" (the candidate compares against itself)`);
}
const RUNS = integerArg(args, 'runs', 20, 2);
const SEEDS_PER_RUN = integerArg(args, 'seeds', 40);
const STRIDE = 1_000_000;
const SEEDBASE = integerArg(args, 'seedbase', 0, 0);
const H2H_GAMES = integerArg(args, 'h2h', 2000);

console.log(
  `Seat-counterbalanced field sweep: ${RUNS} runs x ${SEEDS_PER_RUN} seeds x ${N} rotations = ${RUNS * SEEDS_PER_RUN * N} games`
);
const winPctByRun = Object.fromEntries(field.map(b => [b.name, []]));
const eloByName = Object.fromEntries(field.map(b => [b.name, DEFAULT_RATING]));
let exBetter = 0,
  stBetter = 0,
  h2hTie = 0,
  exWinsGame = 0,
  stWinsGame = 0;
const t0 = Date.now();

for (let run = 0; run < RUNS; run++) {
  const wins = Object.fromEntries(field.map(b => [b.name, 0]));
  let games = 0;
  for (let s = 0; s < SEEDS_PER_RUN; s++) {
    const seed = (SEEDBASE + run) * STRIDE + s + 1;
    for (let r = 0; r < N; r++) {
      const bots = rotatedField(field, r);
      const res = runMatch({ bots, seed, recordHistory: false });
      games++;
      if (res.winnerName) wins[res.winnerName]++;
      // ELO update (sequential, by placement order of names)
      const order = res.placements.map(pi => {
        const bs = res.botStats[pi];
        return { name: bs.name, elo: eloByName[bs.name] };
      });
      for (const u of updateEloRatings(order)) eloByName[u.name] = u.elo;
      // paired head-to-head: placement (lower = better)
      const exP = res.botStats.find(x => x.name === EX).placement;
      const stP = res.botStats.find(x => x.name === ST).placement;
      if (exP < stP) exBetter++;
      else if (stP < exP) stBetter++;
      else h2hTie++;
      if (res.winnerName === EX) exWinsGame++;
      else if (res.winnerName === ST) stWinsGame++;
    }
  }
  for (const b of field) winPctByRun[b.name].push((wins[b.name] / games) * 100);
  process.stdout.write(`\r  run ${run + 1}/${RUNS}`);
}
const secs = (Date.now() - t0) / 1000;
const totalGames = RUNS * SEEDS_PER_RUN * N;
console.log(`\n  done in ${secs.toFixed(0)}s (${(totalGames / secs).toFixed(1)} g/s)\n`);

console.log('Seat-fair marginal win% (95% CI) + path-dependent ELO:');
const rows = field
  .map(b => {
    const w = meanCi(winPctByRun[b.name]);
    return { name: b.name, win: w.mean, ci: w.ci, elo: eloByName[b.name] };
  })
  .sort((a, b) => b.win - a.win);
for (const r of rows) {
  console.log(
    `  ${r.name.padEnd(11)} ${r.win.toFixed(1).padStart(5)} ± ${r.ci.toFixed(1).padStart(4)}   elo ${Math.round(r.elo)}`
  );
}
console.log(`  (fair share = ${(100 / N).toFixed(1)}%)\n`);

// paired sign test on ex-vs-st placement (exclude ties)
const nPair = exBetter + stBetter;
const phat = nPair ? exBetter / nPair : 0;
const { z, p: pTwoSided } = signTest(exBetter, stBetter);
console.log(`Paired per-game head-to-head (Expectimax vs ${ST} placement, seat-fair):`);
console.log(
  `  Expectimax placed higher in ${exBetter} games, ${ST} higher in ${stBetter}, ties ${h2hTie}`
);
console.log(
  `  head-to-head win rate (ex / non-ties) = ${(phat * 100).toFixed(1)}%   z = ${z.toFixed(2)}   p(two-sided) = ${pTwoSided.toExponential(2)}`
);
console.log(
  `  outright game wins: Expectimax ${exWinsGame}, ${ST} ${stWinsGame} (of ${totalGames})\n`
);

const pair = [field.find(b => b.name === EX), field.find(b => b.name === ST)];
let exW = 0,
  stW = 0,
  draws = 0;
const t1 = Date.now();
for (let g = 0; g < H2H_GAMES; g++) {
  // counterbalance seats: even g -> [EX,ST], odd g -> [ST,EX]; same seed pairs both orders
  const seed = SEEDBASE * STRIDE + Math.floor(g / 2) + 1;
  const bots = g % 2 === 0 ? pair : [pair[1], pair[0]];
  const res = runMatch({ bots, seed, recordHistory: false });
  if (res.winnerName === EX) exW++;
  else if (res.winnerName === ST) stW++;
  else draws++;
}
const h2hSecs = (Date.now() - t1) / 1000;
const decided = exW + stW;
const { z: z2, p: p2 } = signTest(exW, stW);
console.log(
  `2-player deterministic head-to-head vs ${ST}: ${H2H_GAMES} games (seat-counterbalanced), ${h2hSecs.toFixed(0)}s`
);
console.log(
  `  Expectimax ${exW} wins (${((exW / H2H_GAMES) * 100).toFixed(1)}%), ${ST} ${stW} (${((stW / H2H_GAMES) * 100).toFixed(1)}%), draws ${draws}`
);
console.log(
  `  win rate among decided = ${(decided ? (exW / decided) * 100 : 0).toFixed(1)}%   z = ${z2.toFixed(2)}   p(two-sided) = ${p2.toExponential(2)}`
);
