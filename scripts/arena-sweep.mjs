#!/usr/bin/env node
// Independent blocks of consecutive seeds. Each block contributes one win rate and Elo per bot.
import { runArena } from '../src/arena/arenaRunner.js';
import { cliArgs, integerArg, arenaBots, printTable } from './lib/cli-utils.mjs';
import { meanCi } from './lib/stats.mjs';

const args = cliArgs(['runs', 'games', 'bots']);
const runCount = integerArg(args, 'runs', 20, 2);
const gamesPerRun = integerArg(args, 'games', 150);
const bots = arenaBots(args.bots);
const STRIDE = Math.max(1_000_000, gamesPerRun * 1000);

console.log(
  `Sweeping ${runCount} runs x ${gamesPerRun} games (${runCount * gamesPerRun} total) ` +
    `with ${bots.length} bots: ${bots.map(b => b.name).join(', ')}`
);
console.log();

const winPct = Object.fromEntries(bots.map(b => [b.name, []]));
const elo = Object.fromEntries(bots.map(b => [b.name, []]));

const startTime = Date.now();

for (let run = 0; run < runCount; run++) {
  let result;
  try {
    result = runArena({
      recordHistory: false,
      retainMatches: false,
      bots,
      gameCount: gamesPerRun,
      baseSeed: run * STRIDE + 1,
    });
  } catch (err) {
    console.error(`\nSweep failed on run ${run + 1}: ${err.message}`);
    process.exit(1);
  }

  for (const bot of result.bots) {
    winPct[bot.name].push(bot.gamesPlayed > 0 ? (bot.wins / bot.gamesPlayed) * 100 : 0);
    elo[bot.name].push(bot.elo);
  }

  process.stdout.write(`\rRuns: ${run + 1}/${runCount}`);
}

const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
console.log(`\n\nCompleted in ${elapsed}s\n`);

// --- Print results table ---

const fairShare = (100 / bots.length).toFixed(1);
console.log(`Fair-share win rate with ${bots.length} bots = ${fairShare}%\n`);

const rows = bots
  .map(b => {
    const w = meanCi(winPct[b.name]);
    const e = meanCi(elo[b.name]);
    return {
      name: b.name,
      win: `${w.mean.toFixed(1)} ± ${w.ci.toFixed(1)}`,
      elo: `${Math.round(e.mean)} ± ${Math.round(e.ci)}`,
      eloMean: e.mean,
    };
  })
  .sort((a, b) => b.eloMean - a.eloMean);

const header = ['Rank', 'Bot', 'Win% (95% CI)', 'ELO (95% CI)'];
const table = [header, ...rows.map((r, i) => [String(i + 1), r.name, r.win, r.elo])];
printTable(table);
