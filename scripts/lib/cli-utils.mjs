import path from 'node:path';

import { compileCustomBot } from '../../src/arena/customBotCompiler.js';
import { runArena } from '../../src/arena/arenaRunner.js';
import { BUILT_IN_BOTS, PLAYER_VISIBLE_BOTS } from '../../src/arena/builtInBots.js';

import { loadBotSource } from './cli-args.mjs';

export * from './cli-args.mjs';

/**
 * Compile a bot file into a callable function.
 * @param {string} filePath
 * @returns {{ name: string, fn: Function, warnings: string[] }}
 */
export function loadBot(filePath) {
  const source = loadBotSource(filePath);
  const name = path.basename(filePath, path.extname(filePath));
  const { fn, warnings } = compileCustomBot(source, name);
  return { name, fn, warnings };
}

/**
 * Resolve a bot identifier: file path or built-in bot name.
 * @param {string} identifier
 * @returns {{ name: string, fn: Function, source: 'file'|'builtin', warnings?: string[] }}
 */
export function resolveBot(identifier) {
  // Check built-in names first (case-insensitive)
  const builtin = BUILT_IN_BOTS.find(b => b.name.toLowerCase() === identifier.toLowerCase());
  if (builtin) {
    return { name: builtin.name, fn: builtin.fn, source: 'builtin' };
  }

  // Try as file path
  const { name, fn, warnings } = loadBot(identifier);
  return { name, fn, source: 'file', warnings };
}

// Explicit filters preserve built-in registry order. The default follows the competitive roster.
export function arenaBots(filter) {
  let bots = PLAYER_VISIBLE_BOTS;
  if (filter) {
    const names = filter.split(',').map(s => s.trim());
    bots = BUILT_IN_BOTS.filter(bot => names.includes(bot.name));
    const missing = names.filter(name => !bots.some(bot => bot.name === name));
    if (missing.length) {
      console.error(`Unknown bot(s): ${missing.join(', ')}`);
      console.error(`Available: ${BUILT_IN_BOTS.map(b => b.name).join(', ')}`);
      process.exit(1);
    }
  }
  if (bots.length < 2) {
    console.error('Need at least 2 bots to run an arena.');
    process.exit(1);
  }
  return bots;
}

export function runCliArena(bots, gameCount, label) {
  const start = Date.now();
  try {
    const result = runArena({
      bots,
      gameCount,
      baseSeed: 1,
      recordHistory: false,
      retainMatches: false,
      onGameComplete: i => {
        if ((i + 1) % 10 === 0 || i + 1 === gameCount)
          process.stdout.write(`\rGames: ${i + 1}/${gameCount}`);
      },
    });
    const elapsed = ((Date.now() - start) / 1000).toFixed(1);
    const turns = label === 'Arena' ? ` (avg ${result.avgTurns} turns/game)` : '';
    console.log(`\n\nCompleted in ${elapsed}s${turns}\n`);
    return result;
  } catch (err) {
    console.error(`\n${label} failed: ${err.message}`);
    process.exit(1);
  }
}
