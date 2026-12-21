import { rollDice, rollAdvantage, resolveBattle } from '../../src/engine/BattleResolver.js';
import { createRng } from '../../src/engine/rng.js';
import { attackOdds } from '../../src/game/attackOdds.js';

function scripted(...faces) {
  let i = 0;
  return { nextInt: () => faces[i++] };
}

it('rolls six-sided dice in order and consumes no draws for an empty pool', () => {
  const rng = createRng(42);
  expect(rollDice(0, rng)).toEqual({ values: [], total: 0 });
  expect(rollDice(-1, rng)).toEqual({ values: [], total: 0 });
  expect(rollDice(8, rng)).toEqual({ values: [4, 3, 6, 5, 2, 4, 2, 4], total: 30 });
});

it('drops the earliest tied face and preserves both roll orders', () => {
  expect(rollAdvantage(3, 2, scripted(2, 6, 1, 2, 4))).toEqual({
    values: [6, 2, 4],
    total: 12,
    dropped: [2, 1],
  });
});

it('keeps the highest faces and consumes exactly count + advantage draws', () => {
  for (let count = 1; count <= 8; count++) {
    for (let advantage = 0; advantage <= 8; advantage++) {
      const expected = createRng(121);
      const raw = rollDice(count + advantage, expected).values;
      const rng = createRng(121);
      const { values, dropped, total } = rollAdvantage(count, advantage, rng);
      expect(rng.state()).toBe(expected.state());
      if (!advantage) expect(values).toEqual(raw);
      expect([...values].sort()).toEqual(raw.sort().slice(advantage));
      expect(dropped.sort()).toEqual(raw.slice(0, advantage));
      expect(total).toBe(values.reduce((a, b) => a + b));
    }
  }
});

it('gives ties to the defender after applying each seat’s handicap', () => {
  const tied = resolveBattle(2, 2, scripted(1, 5, 5, 3, 1, 4, 6), {
    attackerAdvantage: 1,
    defenderAdvantage: 2,
  });
  expect(tied).toEqual({
    attackerRoll: { values: [5, 5], dropped: [1], total: 10 },
    defenderRoll: { values: [4, 6], dropped: [3, 1], total: 10 },
    success: false,
  });
  expect(resolveBattle(1, 1, scripted(4, 3), null).success).toBe(true);
  expect(resolveBattle(1, 1, scripted(4, 4)).success).toBe(false);
});

it('rejects invalid pools and fractional or negative luck', () => {
  for (const count of [0, -1, 1.5, NaN]) {
    expect(() => rollAdvantage(count, 0, createRng(1))).toThrow(RangeError);
    expect(() => resolveBattle(1, count, createRng(1))).toThrow(RangeError);
  }
  for (const advantage of [-1, 1.5, NaN]) {
    expect(() => rollAdvantage(1, advantage, createRng(1))).toThrow(/advantage/);
  }
});

// Compare the preview's combinatorics with every ordered roll through the reducer.
function totals(extra) {
  const distribution = new Map();
  for (let i = 0; i < 6 ** (3 + extra); i++) {
    let n = i;
    const { total } = rollAdvantage(3, extra, {
      nextInt() {
        const face = (n % 6) + 1;
        n = Math.floor(n / 6);
        return face;
      },
    });
    distribution.set(total, (distribution.get(total) ?? 0) + 1);
  }
  return distribution;
}

it('shows the exact 3v3 win chance for every combination of Custom luck levels', () => {
  const rolls = [0, 1, 2].map(totals);
  for (const [a, attack] of rolls.entries()) {
    for (const [d, defense] of rolls.entries()) {
      let wins = 0;
      for (const [atk, n] of attack) {
        for (const [def, m] of defense) if (atk > def) wins += n * m;
      }
      expect(attackOdds(3, 3, a, d)).toBeCloseTo(wins / 6 ** (6 + a + d), 12);
    }
  }
});
