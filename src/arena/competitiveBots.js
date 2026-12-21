/**
 * Load the player-facing implementations for the competition worker, one bot at
 * a time. Each persona module carries its own policy net (about 550 KB), so a
 * run fetches only the nets of the bots it seats (#223). Nothing here imports a
 * bot statically: the worker would bundle every net again.
 *
 * @module arena/competitiveBots
 */
import { COMPETITIVE_ROSTER } from './competitiveRoster.js';
import { adaptLegacyBot } from './legacyBotAdapter.js';

// The heuristic bots read the old game object and are adapted when bound.
const LEGACY_LOADERS = {
  ai_default: () => import('../ai/ai_default.js').then(m => m.ai_default),
  ai_adaptive: () => import('../ai/ai_adaptive.js').then(m => m.ai_adaptive),
  ai_strategist: () => import('../ai/ai_strategist.js').then(m => m.ai_strategist),
  ai_lookahead: () => import('../ai/ai_lookahead.js').then(m => m.ai_lookahead),
};
// The personas already accept a BotState.
const MODERN_LOADERS = {
  ai_conqueror: () => import('../ai/ai_conqueror.js').then(m => m.ai_conqueror),
  ai_blitz: () => import('../ai/ai_blitz.js').then(m => m.ai_blitz),
  ai_survivor: () => import('../ai/ai_survivor.js').then(m => m.ai_survivor),
};

const unloadable = COMPETITIVE_ROSTER.filter(
  bot => !LEGACY_LOADERS[bot.id] && !MODERN_LOADERS[bot.id]
);
if (unloadable.length > 0) {
  throw new Error(
    `Competitive bot(s) with no loader in competitiveBots.js: ${unloadable.map(b => b.id).join(', ')}`
  );
}

// The arena passes a BotState directly. Only the old game-object bots need
// adapting here. In-game adapters expect a GameState and cannot be used.
export function bindBot(bot, legacyBots, modernBots) {
  const implementation = legacyBots[bot.id];
  const fn = implementation ? adaptLegacyBot(implementation, bot.name) : modernBots[bot.id];
  if (typeof fn !== 'function') throw new Error(`Missing built-in bot implementation: ${bot.id}`);
  return { ...bot, fn };
}

// One bound bot per id, shared by every run in a module instance and by
// builtInBots.js, as the eager registry was.
const bound = new Map();

function loadBot(bot) {
  if (!bound.has(bot.id)) {
    const legacy = LEGACY_LOADERS[bot.id];
    const load = legacy ?? MODERN_LOADERS[bot.id];
    const pending = Promise.resolve(load?.()).then(implementation => {
      const implementations = { [bot.id]: implementation };
      return bindBot(bot, legacy ? implementations : {}, implementations);
    });
    bound.set(bot.id, pending);
  }
  return bound.get(bot.id);
}

/**
 * Bind the given roster entries, in the order given.
 *
 * @param {Array<{ id: string, name: string }>} bots - Entries from COMPETITIVE_ROSTER
 * @returns {Promise<Array<{ id: string, name: string, fn: Function }>>}
 */
export function loadCompetitiveBots(bots) {
  return Promise.all(bots.map(loadBot));
}
