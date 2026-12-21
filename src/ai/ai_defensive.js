import { MAX_DICE } from '../engine/constants.js';

// Defensive favors sources with one enemy neighbor. Among those, prefer
// higher dice, then more neighbors. Exact ties go to the last edge scanned.
export const ai_defensive = game => {
  const { adat, AREA_MAX } = game;
  const me = game.get_pn();
  const { area_tc, stock } = game.player[me];
  const protect = area_tc > 4 && stock === 0;
  const info = [];
  for (let i = 0; i < AREA_MAX; i++) {
    const area = adat[i];
    let neighbors = 0;
    let enemies = 0;
    let threats = 0;
    let support = 0;
    for (let j = 0; j < AREA_MAX; j++) {
      if (!area.join[j] || i === j) continue;
      neighbors++;
      if (adat[j].arm === area.arm) {
        support = Math.max(support, adat[j].dice);
      } else {
        enemies++;
        if (adat[j].dice > 2) threats++;
      }
    }
    info.push({ neighbors, enemies, threats, support });
  }

  let bestFrom = -1;
  let bestTo;
  for (let to = 0; to < AREA_MAX; to++) {
    const target = adat[to];
    if (target.arm === me) continue;
    for (let from = 0; from < AREA_MAX; from++) {
      if (!target.join[from] || adat[from].arm !== me) continue;
      const dice = adat[from].dice;
      if (dice !== MAX_DICE && dice <= target.dice) continue;
      if (info[to].support > dice || (protect && info[from].threats >= 2)) continue;

      if (bestFrom !== -1 && info[bestFrom].enemies === 1) {
        const bestDice = adat[bestFrom].dice;
        if (info[from].enemies !== 1 || dice < bestDice) continue;
        if (dice === bestDice && info[from].neighbors < info[bestFrom].neighbors) continue;
      }
      bestFrom = from;
      bestTo = to;
    }
  }

  if (bestFrom === -1) return 0;
  game.area_from = bestFrom;
  game.area_to = bestTo;
};
