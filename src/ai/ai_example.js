import { randomAttack } from './randomAttack.js';

// Basic attacks a random weaker neighbor and passes when none remain.
export const ai_example = game =>
  randomAttack(game, game.get_pn(), (source, target) => source.dice > target.dice);
