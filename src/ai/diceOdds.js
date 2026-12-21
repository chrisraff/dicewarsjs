import { MAX_DICE } from '../engine/constants.js';

export { MAX_DICE };

// WIN_TABLE[a][d] is the probability the attacker rolls strictly higher.
// Preserve the convolution order because bot scores and observations use
// the resulting floating-point values directly.
function buildWinTable() {
  const distributions = [[1]]; // Zero dice sum to zero with certainty.
  for (let n = 1; n <= MAX_DICE; n++) {
    const previous = distributions[n - 1];
    const current = new Array(6 * n + 1).fill(0);
    for (let sum = n - 1; sum < previous.length; sum++) {
      for (let face = 1; face <= 6; face++) current[sum + face] += previous[sum] / 6;
    }
    distributions.push(current);
  }

  const table = Array.from({ length: MAX_DICE + 1 }, () => new Array(MAX_DICE + 1).fill(0));
  for (let a = 1; a <= MAX_DICE; a++) {
    let cumulative = 0;
    const higher = distributions[a].map(p => {
      cumulative += p;
      return 1 - cumulative;
    });
    for (let d = 1; d <= MAX_DICE; d++) {
      const defense = distributions[d];
      for (let sum = d; sum < defense.length && sum < higher.length; sum++) {
        table[a][d] += defense[sum] * higher[sum];
      }
    }
  }
  return table;
}

export const WIN_TABLE = buildWinTable();

export function winProbability(attackerDice, defenderDice) {
  if (attackerDice < 1 || defenderDice < 1) return 0;
  return WIN_TABLE[Math.min(attackerDice, MAX_DICE)][Math.min(defenderDice, MAX_DICE)];
}
