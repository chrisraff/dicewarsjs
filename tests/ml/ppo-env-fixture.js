import { createGame } from '../../src/engine/GameRunner.js';
import { createBotState } from '../../src/arena/botState.js';
import { encodeObservationForInference } from '../../src/arena/encodeObservation.js';
import { ai_bc } from '../../src/ai/ai_bc.js';
import { forward, argmax } from '../../src/ai/bcForward.js';
import { BC_POLICY } from '../../src/ai/bcPolicyWeights.js';
import { runSelfPlayEpisode } from '../../scripts/lib/ppo-env.mjs';

export const maxAreas = BC_POLICY.config.maxAreas;
export const bcPlayers = Array.from({ length: 7 }, (_, i) => ({ name: `bc${i}`, fn: ai_bc }));
export const mimicBC = encoded => argmax(forward(BC_POLICY, encoded).logits);
export const stop = encoded => encoded.moves.length - 1;

export function episode(options) {
  return runSelfPlayEpisode({
    seed: 777,
    opponents: bcPlayers.slice(1),
    learnerSeat: 2,
    maxAreas,
    maxTurns: 500,
    chooseAction: stop,
    ...options,
  });
}

export function observation(seed = 1) {
  const state = createGame({ seed, playerCount: 7, recordHistory: false });
  const botState = createBotState(state, state.turnOrder[state.currentPlayerIndex]);
  const encoded = encodeObservationForInference(botState, { maxAreas });
  return { state, botState, encoded, maxAreas };
}
