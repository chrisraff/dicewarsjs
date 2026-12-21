import { makePolicyBot } from './makePolicyBot.js';
import { BC_POLICY } from './bcPolicyWeights.js';

// The behavioral clone of Lookahead. Sweeps can substitute a checkpoint or
// subtract a bias from the STOP logit to measure a more aggressive policy.
export function makeBC({ stopBias = 0, onDecision, policy = BC_POLICY } = {}) {
  return makePolicyBot({ policy, stopBias, onDecision });
}

export const ai_bc = makeBC();

export default ai_bc;
