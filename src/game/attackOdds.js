import { winProbability } from '../ai/diceOdds.js';

// Only dice counts and luck levels are cached. Neither depends on the board.
const distributions = new Map();

/** Count outcomes by sum of the highest `count` dice, as in rollAdvantage. */
function keptTotals(count, extra) {
  const key = `${count}:${extra}`;
  if (distributions.has(key)) return distributions.get(key);

  const totals = new Array(6 * count + 1).fill(0);
  // Count copies of each face from high to low, keeping the first "count".
  // This visits face counts instead of enumerating up to 6^16 ordered rolls.
  function tally(face, left, sum, ways) {
    const slots = Math.max(0, left - extra);
    if (face === 1 || slots === 0) {
      // Only ones remain, or all remaining dice will be dropped.
      totals[sum + slots] += ways * face ** left;
      return;
    }
    let choose = 1;
    for (let copies = 0; copies <= left; copies++) {
      tally(face - 1, left - copies, sum + face * Math.min(slots, copies), ways * choose);
      // Number of ways to pick the positions showing this face, C(left, copies + 1).
      choose = (choose * (left - copies)) / (copies + 1);
    }
  }
  tally(6, count + extra, 0, 1);
  distributions.set(key, totals);
  return totals;
}

/** Exact odds for an engine battle, including Custom luck on either side. */
export function attackOdds(attackerDice, defenderDice, attackerAdvantage, defenderAdvantage) {
  if (attackerDice > 6 * defenderDice) return 1;
  if (!attackerAdvantage && !defenderAdvantage) return winProbability(attackerDice, defenderDice);

  const attack = keptTotals(attackerDice, attackerAdvantage);
  const defense = keptTotals(defenderDice, defenderAdvantage);
  let wins = 0;
  let lowerRolls = 0;
  for (let sum = 1; sum < attack.length; sum++) {
    lowerRolls += defense[sum - 1] ?? 0;
    wins += attack[sum] * lowerRolls;
  }
  return wins / 6 ** (attackerDice + defenderDice + attackerAdvantage + defenderAdvantage);
}
