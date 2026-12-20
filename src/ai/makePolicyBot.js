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
  const ctx = { maxAreas: policy.config.maxAreas };
  return function bc(botState) {
    const encoded = encodeObservationForInference(botState, ctx);
    const { logits } = forward(policy, encoded);

    /*
     * The encoder appends exactly one trailing STOP edge (moves[last] === null), so the
     * STOP logit is the last one. Assert that invariant before shifting it, so a future
     * encoder change biases nothing silently rather than mis-steering a real attack edge.
     */
    const stopIdx = logits.length - 1;
    if (encoded.moves[stopIdx] !== null) {
      throw new Error(
        'makePolicyBot: trailing edge is not STOP (moves[last] !== null) — encoder layout changed.'
      );
    }
    logits[stopIdx] -= stopBias;

    /*
     * moves[i] is {from,to} for an attack, null for the STOP edge — so argmax → STOP
     * naturally returns null (end turn). No masking needed: every edge is legal.
     */
    const choice = argmax(logits);
    if (onDecision) onDecision(choice === stopIdx);
    return encoded.moves[choice];
  };
}
