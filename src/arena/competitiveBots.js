/** Bind only the player-facing implementations in the competition worker. */
import { ai_default } from '../ai/ai_default.js';
import { ai_adaptive } from '../ai/ai_adaptive.js';
import { ai_strategist } from '../ai/ai_strategist.js';
import { ai_lookahead } from '../ai/ai_lookahead.js';
import { ai_conqueror } from '../ai/ai_conqueror.js';
import { ai_blitz } from '../ai/ai_blitz.js';
import { ai_survivor } from '../ai/ai_survivor.js';
import { COMPETITIVE_ROSTER } from './competitiveRoster.js';
import { adaptLegacyBot } from './legacyBotAdapter.js';

const legacy = { ai_default, ai_adaptive, ai_strategist, ai_lookahead };
const modern = { ai_conqueror, ai_blitz, ai_survivor };

// The arena passes a BotState directly. Only the old game-object bots need
// adapting here. In-game adapters expect a GameState and cannot be used.
export function bindBot(bot, legacyBots, modernBots) {
  const implementation = legacyBots[bot.id];
  const fn = implementation ? adaptLegacyBot(implementation, bot.name) : modernBots[bot.id];
  if (typeof fn !== 'function') throw new Error(`Missing built-in bot implementation: ${bot.id}`);
  return { ...bot, fn };
}

export const PLAYER_VISIBLE_BOTS = COMPETITIVE_ROSTER.map(bot => bindBot(bot, legacy, modern));
