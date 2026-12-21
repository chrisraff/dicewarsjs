import { legacyBots, modernBots } from '../arena/competitiveBots.js';
import { adaptModernBot } from '../arena/modernBotAdapter.js';

// Keep implementations and weights off the setup screen until a bot is selected.
export const load_ai_default = legacyBots.ai_default;
export const load_ai_defensive = async () => (await import('./ai_defensive.js')).ai_defensive;
export const load_ai_example = async () => (await import('./ai_example.js')).ai_example;
export const load_ai_adaptive = legacyBots.ai_adaptive;
export const load_ai_strategist = legacyBots.ai_strategist;
export const load_ai_lookahead = legacyBots.ai_lookahead;
export const load_ai_expectimax = async () => (await import('./ai_expectimax.js')).ai_expectimax;

// Personas consume sanitized BotState. Only the in-game loop needs the adapter.
export const load_ai_conqueror = async () =>
  adaptModernBot(await modernBots.ai_conqueror(), 'ai_conqueror');
export const load_ai_blitz = async () => adaptModernBot(await modernBots.ai_blitz(), 'ai_blitz');
export const load_ai_survivor = async () =>
  adaptModernBot(await modernBots.ai_survivor(), 'ai_survivor');

// General bots are ordered strongest first. Defensive and Basic are available
// here for Easy mode despite being hidden on the competitive roster.
export const AI_STRATEGIES = {
  __proto__: null,
  ai_lookahead: {
    name: 'Lookahead AI',
    description: 'Searches win/loss branches with exact dice odds and board-value evaluation',
    difficulty: 5,
    loader: load_ai_lookahead,
  },
  ai_strategist: {
    name: 'Strategist AI',
    description: 'Scores every attack by exact expected value of income and risk',
    difficulty: 5,
    loader: load_ai_strategist,
  },
  ai_adaptive: {
    name: 'Adaptive AI',
    description: 'Adapts strategy based on game conditions',
    difficulty: 4,
    loader: load_ai_adaptive,
  },
  ai_default: {
    name: 'Balanced AI',
    description: 'A balanced approach that weighs attack and defense equally',
    difficulty: 3,
    loader: load_ai_default,
  },

  ai_defensive: {
    name: 'Defensive AI',
    description: 'Prioritizes protecting vulnerable territories',
    difficulty: 2,
    loader: load_ai_defensive,
  },
  ai_example: {
    name: 'Basic AI',
    description: 'Simple implementation for educational purposes',
    difficulty: 1,
    loader: load_ai_example,
  },

  ai_expectimax: {
    name: 'Expectimax AI',
    description: 'Chance-node expectimax over win/loss outcomes weighted by exact dice odds',
    difficulty: 5,
    hidden: true,
    loader: load_ai_expectimax,
  },

  ai_conqueror: {
    name: 'Conqueror',
    description: 'Balanced self-play net that plays the long game. The strongest bot head-to-head',
    difficulty: 5,
    category: 'self-play',
    loader: load_ai_conqueror,
  },
  ai_blitz: {
    name: 'Blitz',
    description:
      'Aggressive self-play net that ends games fast. Most outright wins in the bot field',
    difficulty: 5,
    category: 'self-play',
    loader: load_ai_blitz,
  },
  ai_survivor: {
    name: 'Survivor',
    description:
      'Patient self-play net that outlasts rivals. Best average placement in the bot field',
    difficulty: 5,
    category: 'self-play',
    loader: load_ai_survivor,
  },
};

for (const [id, strategy] of Object.entries(AI_STRATEGIES)) {
  strategy.id = id;
  strategy.implementation = null;
}

export function getAIById(aiId) {
  return AI_STRATEGIES[aiId] || AI_STRATEGIES.ai_default;
}

export async function getAIImplementation(aiId) {
  const strategy = getAIById(aiId);
  if (strategy.implementation) return strategy.implementation;
  // A lineup can use the same bot in several seats. Share the first load and allow retries.
  strategy.pending ??= strategy.loader();
  try {
    const fn = await strategy.pending;
    if (typeof fn !== 'function') throw new TypeError(`Missing bot implementation: ${strategy.id}`);
    strategy.implementation = fn;
    return fn;
  } finally {
    strategy.pending = null;
  }
}

export function getAllAIStrategies() {
  return Object.values(AI_STRATEGIES);
}

export function getAIStrategiesByCategory() {
  const visible = getAllAIStrategies().filter(s => !s.hidden);
  return {
    selfPlay: visible.filter(s => s.category === 'self-play'),
    general: visible.filter(s => s.category !== 'self-play'),
  };
}
