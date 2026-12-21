/**
 * Full built-in registry for the CLI, online tournament and ML eval harness.
 * The browser worker loads only the bots a run seats from competitiveBots.js,
 * which skips the internal PPO baseline and the hidden heuristics. Keep both
 * exports on the same entries.
 *
 * Node only: the top-level await below binds every playable bot before any
 * importer runs, so the command-line tools keep a synchronous registry.
 *
 * @module arena/builtInBots
 */

import { ai_example } from '../ai/ai_example.js';
import { ai_defensive } from '../ai/ai_defensive.js';
import { ai_expectimax } from '../ai/ai_expectimax.js';
import { ai_bc } from '../ai/ai_bc.js';
import { ai_ppo } from '../ai/ai_ppo.js';
import { bindBot, loadCompetitiveBots } from './competitiveBots.js';
import { BUILT_IN_ROSTER, COMPETITIVE_ROSTER } from './competitiveRoster.js';

export const PLAYER_VISIBLE_BOTS = await loadCompetitiveBots(COMPETITIVE_ROSTER);

const legacy = { ai_example, ai_defensive, ai_expectimax };
// BC and the frozen PPO strength baseline already accept BotState (#52).
const modern = { ai_bc, ai_ppo };

export const BUILT_IN_BOTS = BUILT_IN_ROSTER.map(bot => {
  if (bot.hidden) return bindBot(bot, legacy, modern);
  return PLAYER_VISIBLE_BOTS.find(visible => visible.id === bot.id);
});
