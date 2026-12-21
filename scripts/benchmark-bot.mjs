#!/usr/bin/env node
import {
  cliArgs,
  integerArg,
  cliError,
  resolveBot,
  colors,
  printTable,
  runCliArena,
} from './lib/cli-utils.mjs';
import { BUILT_IN_BOTS, PLAYER_VISIBLE_BOTS } from '../src/arena/builtInBots.js';

const args = cliArgs(['games'], { maxPaths: 1 });
const identifier = args.paths[0];

const available = `Built-in bots: ${BUILT_IN_BOTS.map(b => b.name).join(', ')}`;
if (!identifier)
  cliError(`Usage: npm run benchmark-bot -- <file|bot-name> [--games N]\n${available}`);

const gameCount = integerArg(args, 'games', 50);

let targetBot;
try {
  targetBot = resolveBot(identifier);
} catch (err) {
  cliError(`Error: ${err.message}\n${available}`);
}

const sourceLabel = targetBot.source === 'builtin' ? '(built-in)' : `(from ${identifier})`;
console.log(`Benchmarking: ${colors.bold}${targetBot.name}${colors.reset} ${sourceLabel}`);

for (const w of targetBot.warnings ?? [])
  console.log(`  ${colors.yellow}Warning:${colors.reset} ${w}`);

let totalMs = 0;
let callCount = 0;
let errorCount = 0;

function timedBot(state) {
  const start = performance.now();
  try {
    return targetBot.fn(state);
  } catch (err) {
    errorCount++;
    throw err;
  } finally {
    totalMs += performance.now() - start;
    callCount++;
  }
}

// A file bot may share a name with an existing opponent.
const customCollision =
  targetBot.source !== 'builtin' && BUILT_IN_BOTS.some(b => b.name === targetBot.name);
const targetName = customCollision ? `${targetBot.name} (custom)` : targetBot.name;
const opponents = PLAYER_VISIBLE_BOTS.filter(b => b.name !== targetName);
const bots = [{ name: targetName, fn: timedBot }, ...opponents];

console.log(`Running ${gameCount} games against ${opponents.length} opponents...\n`);

const result = runCliArena(bots, gameCount, 'Benchmark');
const targetStats = result.bots.find(b => b.name === targetName);

if (!targetStats) {
  console.error(`Error: Could not find stats for "${targetName}" in arena results.`);
  console.error(`Available bots: ${result.bots.map(b => b.name).join(', ')}`);
  process.exit(1);
}

console.log(`Results for ${colors.bold}"${targetName}"${colors.reset}:\n`);

console.log('  Timing');
console.log(`    Total time:     ${totalMs.toFixed(1)} ms`);
console.log(`    Moves:          ${callCount.toLocaleString()}`);
console.log(`    Avg ms/move:    ${callCount > 0 ? (totalMs / callCount).toFixed(3) : '0.000'} ms`);
if (errorCount > 0) {
  console.log(`    Errors:         ${errorCount}`);
}

console.log();
console.log('  Performance');
console.log(`    ELO:            ${targetStats.elo}`);
console.log(
  `    Wins:           ${targetStats.wins}/${targetStats.gamesPlayed} (${targetStats.gamesPlayed > 0 ? ((targetStats.wins / targetStats.gamesPlayed) * 100).toFixed(1) : '0.0'}%)`
);
console.log(`    Avg Placement:  ${targetStats.avgPlacement}`);
console.log(`    Attack Win Rate: ${(targetStats.attackWinRate * 100).toFixed(1)}%`);
if (targetStats.errors > 0 || targetStats.invalidMoves > 0 || targetStats.maxMovesHit > 0) {
  console.log(
    `    Forced ends:    ${targetStats.errors} error(s), ` +
      `${targetStats.invalidMoves} invalid move(s), ${targetStats.maxMovesHit} cap-hit turn(s)`
  );
}

console.log();
console.log('  Comparison (all bots by ELO):');

const header = ['Rank', 'Bot', 'ELO', 'Win%'];
const rows = result.bots.map((bot, i) => [
  String(i + 1),
  bot.name,
  String(bot.elo),
  bot.gamesPlayed > 0 ? `${((bot.wins / bot.gamesPlayed) * 100).toFixed(1)}%` : '0%',
]);

printTable([header, ...rows], { right: true, indent: '    ' });
