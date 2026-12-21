/**
 * Shared inference for the playable personas and the evaluation bots.
 * Import no policy weights here. Each consumer supplies just its own model.
 */
import {
  assertPolicyEncodingCompatible,
  encodeObservationForInference,
} from '../arena/encodeObservation.js';
import { argmax, forward } from './bcForward.js';

/**
 * @param {Object} opts
 * @param {import('./bcPolicyWeights.js').BC_POLICY} opts.policy - Exported policy
 * @param {number} [opts.stopBias=0] - Penalty subtracted from the STOP logit
 * @param {(stopped: boolean) => void} [opts.onDecision] - Observe the chosen action
 * @returns {(botState: import('../arena/types.js').BotState) => ({ from: number, to: number } | null)}
 */
export function makePolicyBot({ policy, stopBias = 0, onDecision }) {
  assertPolicyEncodingCompatible(policy, 'makePolicyBot');
  return function bc(botState) {
    const encoded = encodeObservationForInference(botState);
    const { logits } = forward(policy, encoded);

    // Guard the trailing STOP edge before applying the bias.
    const stopIdx = logits.length - 1;
    if (encoded.moves[stopIdx] !== null) {
      throw new Error(
        'makePolicyBot: trailing edge is not STOP (moves[last] !== null) — encoder layout changed.'
      );
    }
    logits[stopIdx] -= stopBias;

    const choice = argmax(logits);
    if (onDecision) onDecision(choice === stopIdx);
    return encoded.moves[choice];
  };
}
