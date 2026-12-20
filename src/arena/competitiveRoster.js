/**
 * The browser pickers need names and groups before anyone starts a match.
 * Keep this registry independent of bot code and neural weights.
 *
 * The full list retains the CLI and training harness order. Hidden here means
 * off competitive surfaces. The game-setup picker in aiConfig.js also offers
 * Example and Defensive for Easy games (#167). The persona flag keeps the
 * self-play bots out of the ppo:gate reference field.
 */
export const BUILT_IN_ROSTER = [
  { id: 'ai_example', name: 'Example', hidden: true },
  { id: 'ai_default', name: 'Default' },
  { id: 'ai_defensive', name: 'Defensive', hidden: true },
  { id: 'ai_adaptive', name: 'Adaptive' },
  { id: 'ai_strategist', name: 'Strategist' },
  { id: 'ai_lookahead', name: 'Lookahead' },
  { id: 'ai_expectimax', name: 'Expectimax', hidden: true },
  { id: 'ai_bc', name: 'BC', hidden: true },
  { id: 'ai_ppo', name: 'PPO', hidden: true },
  { id: 'ai_conqueror', name: 'Conqueror', persona: true },
  { id: 'ai_blitz', name: 'Blitz', persona: true },
  { id: 'ai_survivor', name: 'Survivor', persona: true },
];

// Competitive seats are strongest first (#164). A newly visible bot needs an
// explicit placement so every screen, worker and CLI run uses the same order.
const STRENGTH_ORDER = [
  'ai_conqueror',
  'ai_blitz',
  'ai_survivor',
  'ai_lookahead',
  'ai_strategist',
  'ai_adaptive',
  'ai_default',
];

export const COMPETITIVE_ROSTER = STRENGTH_ORDER.map(id => {
  const bot = BUILT_IN_ROSTER.find(b => b.id === id);
  if (!bot || bot.hidden) {
    throw new Error(`STRENGTH_ORDER lists a missing or hidden bot: "${id}"`);
  }
  return bot;
});

const unlisted = BUILT_IN_ROSTER.filter(b => !b.hidden && !STRENGTH_ORDER.includes(b.id));
if (unlisted.length > 0) {
  throw new Error(
    `Un-hidden built-in bot(s) missing from STRENGTH_ORDER: ${unlisted.map(b => b.id).join(', ')}`
  );
}

/** Keep the same icon across setup, standings and shuffled replay seats. */
export function competitorIndex(name) {
  return COMPETITIVE_ROSTER.findIndex(bot => bot.name === name);
}
