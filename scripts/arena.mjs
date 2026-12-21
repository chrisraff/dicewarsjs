#!/usr/bin/env node
// npm run arena -- --games 100 --bots Default,Lookahead
import { cliArgs, integerArg, arenaBots, runCliArena, printTable } from './lib/cli-utils.mjs';

const args = cliArgs(['games', 'bots']);
const gameCount = integerArg(args, 'games', 100);
const bots = arenaBots(args.bots);

console.log(
  `Running ${gameCount} games with ${bots.length} bots: ${bots.map(b => b.name).join(', ')}`
);
console.log();

const result = runCliArena(bots, gameCount, 'Arena');

if (result.failedGames > 0) {
  console.log(`Warning: ${result.failedGames} game(s) failed\n`);
}

// --- Print results table ---

const header = ['Rank', 'Bot', 'ELO', 'Wins', 'Win%', 'Avg Place', 'Atk Win%'];
const rows = result.bots.map((bot, i) => [
  String(i + 1),
  bot.name,
  String(bot.elo),
  String(bot.wins),
  bot.gamesPlayed > 0 ? `${((bot.wins / bot.gamesPlayed) * 100).toFixed(1)}%` : '0%',
  String(bot.avgPlacement),
  `${(bot.attackWinRate * 100).toFixed(1)}%`,
]);

printTable([header, ...rows], { right: true });
