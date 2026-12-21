export function rollDice(count, rng) {
  if (count <= 0) return { values: [], total: 0 };
  const values = new Array(count);
  let total = 0;
  for (let i = 0; i < count; i++) {
    values[i] = rng.nextInt(1, 6);
    total += values[i];
  }
  return { values, total };
}

/**
 * Roll count + advantage faces. Drop the lowest, breaking ties earliest first.
 * Keep both arrays in roll order so the animation and replay agree.
 */
export function rollAdvantage(count, advantage, rng) {
  if (!Number.isInteger(count) || count < 1) {
    throw new RangeError(`rollAdvantage: count must be an integer >= 1, got ${count}`);
  }
  if (!Number.isInteger(advantage) || advantage < 0) {
    throw new RangeError(`rollAdvantage: advantage must be an integer >= 0, got ${advantage}`);
  }

  const { values, total } = rollDice(count + advantage, rng);
  if (!advantage) return { values, total, dropped: [] };

  // The cutoff face can straddle the split. Reserve only the required
  // number of copies of each face to drop, then walk the original roll.
  const drops = new Array(7).fill(0);
  for (const face of values) drops[face]++;
  let remaining = advantage;
  for (let face = 1; face <= 6; face++) {
    drops[face] = Math.min(drops[face], remaining);
    remaining -= drops[face];
  }
  const kept = [];
  const dropped = [];
  let sum = total;
  for (const face of values) {
    if (drops[face]) {
      drops[face]--;
      dropped.push(face);
      sum -= face;
    } else {
      kept.push(face);
    }
  }
  return { values: kept, total: sum, dropped };
}

/** @returns {import('./types.js').BattleResult} Ties go to the defender. */
export function resolveBattle(attackerDice, defenderDice, rng, options) {
  if (attackerDice < 1 || defenderDice < 1) {
    throw new RangeError(
      `resolveBattle: dice counts must be positive, got attacker=${attackerDice}, defender=${defenderDice}`
    );
  }
  const { attackerAdvantage = 0, defenderAdvantage = 0 } = options ?? {};
  const attackerRoll = rollAdvantage(attackerDice, attackerAdvantage, rng);
  const defenderRoll = rollAdvantage(defenderDice, defenderAdvantage, rng);
  return { attackerRoll, defenderRoll, success: attackerRoll.total > defenderRoll.total };
}
