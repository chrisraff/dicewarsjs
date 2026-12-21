import { makePolicyBot } from './makePolicyBot.js';
import { BC_POLICY } from './ppoPolicyWeights.js';

// Frozen v2 self-play baseline for the evaluation harness.
export const ai_ppo = makePolicyBot({ policy: BC_POLICY });

export default ai_ppo;
