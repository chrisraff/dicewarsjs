import { COMPETITIVE_ROSTER } from './competitiveRoster.js';
import { adaptLegacyBot } from './legacyBotAdapter.js';

// The game and the worker share URLs and download only the selected models.
function persona(loadPolicy) {
  return async () => {
    const [{ makePolicyBot }, { BC_POLICY }] = await Promise.all([
      import('../ai/makePolicyBot.js'),
      loadPolicy(),
      // The worker would otherwise wait for the model before fetching its decoder.
      import('../ai/unpackPolicyWeights.js'),
    ]);
    return makePolicyBot({ policy: BC_POLICY });
  };
}

// The calling convention is independent of which bots count as personas for evaluation.
export const legacyBots = {
  __proto__: null,
  ai_default: async () => (await import('../ai/ai_default.js')).ai_default,
  ai_adaptive: async () => (await import('../ai/ai_adaptive.js')).ai_adaptive,
  ai_strategist: async () => (await import('../ai/ai_strategist.js')).ai_strategist,
  ai_lookahead: async () => (await import('../ai/ai_lookahead.js')).ai_lookahead,
};
export const modernBots = {
  __proto__: null,
  ai_conqueror: persona(() => import('../ai/conquerorPolicyWeights.js')),
  ai_blitz: persona(() => import('../ai/blitzPolicyWeights.js')),
  ai_survivor: persona(() => import('../ai/survivorPolicyWeights.js')),
};

for (const { id } of COMPETITIVE_ROSTER) {
  if (!legacyBots[id] && !modernBots[id]) throw new Error(`Missing competitive bot loader: ${id}`);
}

export function bindBot(bot, legacy, modern) {
  const fn = legacy[bot.id] ?? modern[bot.id];
  if (typeof fn !== 'function') throw new Error(`Missing built-in bot implementation: ${bot.id}`);
  return { ...bot, fn: legacy[bot.id] ? adaptLegacyBot(fn, bot.name) : fn };
}

// The CLI roster and repeat runs share bindings. Drop failed loads so a retry
// can recover from a temporary network failure.
const bound = new Map();

async function loadBot(bot) {
  const { id } = bot;
  if (bound.has(id)) return bound.get(id);
  const legacy = legacyBots[id];
  const load = legacy ?? modernBots[id];
  if (!load) throw new Error(`Missing built-in bot implementation: ${id}`);
  const pending = load()
    .then(fn => {
      const implementations = { [id]: fn };
      return bindBot(bot, legacy ? implementations : {}, implementations);
    })
    .catch(cause => {
      bound.delete(id);
      throw new Error(`Couldn’t load ${bot.name}. Reload the page or choose another bot.`, {
        cause,
      });
    });
  bound.set(id, pending);
  return pending;
}

export function loadCompetitiveBots(bots) {
  return Promise.all(bots.map(loadBot));
}
