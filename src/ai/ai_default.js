import { randomAttack } from './randomAttack.js';

// The original AI ranks by dice (ties go to the lower seat) and gangs up on
// the first player with over 40% of all dice.
export const ai_default = game => {
  const { player, adat } = game;
  const me = game.jun[game.ban];
  for (const p of player) {
    p.area_c = 0;
    p.dice_c = 0;
  }
  let total = 0;
  for (let i = 1; i < game.AREA_MAX; i++) {
    const { size, arm, dice } = adat[i];
    if (!size) continue;
    player[arm].area_c++;
    player[arm].dice_c += dice;
    total += dice;
  }
  const ranked = player.slice().sort((a, b) => b.dice_c - a.dice_c);
  for (let i = 0; i < ranked.length; i++) ranked[i].dice_jun = i;

  const dominant = player.findIndex(p => p.dice_c > total * 0.4);
  return randomAttack(game, me, (source, target) => {
    if (dominant !== -1 && me !== dominant && target.arm !== dominant) return false;
    if (source.dice !== target.dice) return source.dice > target.dice;
    // Always draw on ties, even when a top-ranked player makes the attack certain.
    return game.random() > 0.1 || player[me].dice_jun === 0 || player[target.arm].dice_jun === 0;
  });
};
