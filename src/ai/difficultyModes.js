// Presets are sliced to the table size, starting with the human seat.
// Custom is UI-only and can reproduce any preset from picker-visible bots.
import { AI_STRATEGIES } from './aiConfig.js';

/** Every lineup covers the maximum table: 1 human seat + 7 AI seats. */
export const LINEUP_SLOTS = 8;

export const DIFFICULTY_MODES = {
  easy: {
    id: 'easy',
    name: 'Easy',
    description: 'Forgiving opponents. A first game you can win',
    lineup: [
      null,
      'ai_example',
      'ai_defensive',
      'ai_example',
      'ai_default',
      'ai_defensive',
      'ai_example',
      'ai_default',
    ],
  },
  standard: {
    id: 'standard',
    name: 'Standard',
    description: 'The classic Dice Wars experience: the original game AI in every seat',
    lineup: [null, ...Array(LINEUP_SLOTS - 1).fill('ai_default')],
  },
  hard: {
    id: 'hard',
    name: 'Hard',
    description: 'The strongest roster: the self-play personas lead the field',
    lineup: [
      null,
      'ai_conqueror',
      'ai_blitz',
      'ai_survivor',
      'ai_lookahead',
      'ai_strategist',
      'ai_adaptive',
      'ai_default',
    ],
  },
};

export function assertValidLineup(modeId, lineup, registry = AI_STRATEGIES) {
  if (!Array.isArray(lineup) || lineup.length !== LINEUP_SLOTS) {
    throw new Error(`Difficulty mode "${modeId}": lineup must have exactly ${LINEUP_SLOTS} slots`);
  }
  if (lineup[0] !== null) {
    throw new Error(`Difficulty mode "${modeId}": slot 0 is the human seat and must be null`);
  }
  for (const id of lineup.slice(1)) {
    const entry = registry[id];
    if (!entry) {
      throw new Error(`Difficulty mode "${modeId}": unknown bot id "${id}"`);
    }
    if (entry.hidden) {
      throw new Error(
        `Difficulty mode "${modeId}": bot "${id}" is hidden from the picker, so Custom mode could not reproduce this preset`
      );
    }
  }
}

for (const mode of Object.values(DIFFICULTY_MODES)) {
  assertValidLineup(mode.id, mode.lineup);
}

/**
 * The preset lineup for a mode, sliced to the chosen player count.
 *
 * @param {string} modeId - A DIFFICULTY_MODES key ('custom' has no preset and throws).
 * @param {number} playerCount - 2–8; slot 0 of the result is the human seat.
 * @returns {(string|null)[]}
 */
export function lineupForMode(modeId, playerCount) {
  const mode = DIFFICULTY_MODES[modeId];
  if (!mode) {
    throw new Error(`Unknown difficulty mode "${modeId}"`);
  }
  return mode.lineup.slice(0, playerCount);
}
