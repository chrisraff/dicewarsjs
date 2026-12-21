import {
  signTest,
  meanCi,
  tCrit,
  tCritOneSided,
  tSf,
  holmAdjust,
} from '../../scripts/lib/stats.mjs';

it('uses sample variance and switches to the normal approximation after 30 degrees of freedom', () => {
  const sample = meanCi([10, 12, 14]);
  expect(sample.mean).toBe(12);
  expect(sample.ci).toBeCloseTo((4.303 * 2) / Math.sqrt(3), 12);
  const large = meanCi(Array(16).fill([10, 14]).flat());
  expect(large.mean).toBe(12);
  expect(large.ci).toBeCloseTo((1.96 * 2) / Math.sqrt(31), 12);
  expect(tCritOneSided(31)).toBe(1.645);
});

it('uses both tails of the placement sign test and handles a tie', () => {
  expect(signTest(0, 0)).toEqual({ z: 0, p: 1 });
  expect(signTest(7, 9).z).toBe(-0.5);
  expect(signTest(7, 9).p).toBeCloseTo(0.617075, 5);
  expect(signTest(7, 9).p).toBe(signTest(9, 7).p);
});

it('matches scipy.stats.t.sf from small samples through the normal limit', () => {
  // SciPy 1.13.1, [observed t, degrees of freedom, upper tail].
  for (const [t, df, p] of [
    [2.262, 9, 0.0250064228],
    [1.833, 9, 0.05000897],
    [12.706, 1, 0.0250004012],
    [1, 2, 0.2113248654],
    [2.5, 4, 0.0333832724],
    [0.5, 7, 0.3162035678],
    [3.3, 19, 0.0018826754],
    [-1.5, 6, 0.9078596319],
    [4.2426406871, 4, 0.0066177998],
    [1.6449, 1e6, 0.0499953746],
  ]) {
    expect(tSf(t, df)).toBeCloseTo(p, 8);
    expect(tSf(-t, df)).toBeCloseTo(1 - p, 8);
  }
  expect(tSf(0, 7)).toBe(0.5);
  expect(tSf(1, 1)).toBeCloseTo(0.25, 12);
});

it('inverts every rounded critical value and rejects undefined tests', () => {
  for (let df = 1; df <= 30; df++) {
    expect(tSf(tCrit(df), df)).toBeCloseTo(0.025, 4);
    expect(tSf(tCritOneSided(df), df)).toBeCloseTo(0.05, 4);
  }
  for (const t of [NaN, Infinity]) expect(() => tSf(t, 5)).toThrow(/t must be finite/);
  for (const df of [0, -2, NaN]) expect(() => tSf(1, df)).toThrow(/df must be a positive/);
});

it('blocks later Holm ranks after the first failure, even when they meet their own threshold', () => {
  const tests = [0.01, 0.04, 0.03, 0.005].map((p, i) => Object.freeze({ name: String(i), p }));
  const results = holmAdjust(Object.freeze(tests));
  expect(results.map(t => t.name)).toEqual(['0', '1', '2', '3']);
  expect(results.map(t => t.rank)).toEqual([2, 4, 3, 1]);
  expect(results.map(t => t.reject)).toEqual([true, false, false, true]);
  expect(results.map(t => t.pAdj)).toEqual([0.03, 0.06, 0.06, 0.02]);
  expect(results.map(t => t.threshold)).toEqual([0.05 / 3, 0.05, 0.025, 0.0125]);
});

it('keeps ties, unscored tests and absent tests in the registered family', () => {
  const [a, b, c] = holmAdjust(
    [
      { name: 'A', p: 0.02 },
      { name: 'B', p: null },
      { name: 'C', p: 0.02 },
    ],
    { familySize: 4 }
  );
  expect(a).toMatchObject({ rank: 1, pAdj: 0.08, threshold: 0.0125, reject: false });
  expect(b).toMatchObject({ rank: null, pAdj: null, threshold: null, reject: false });
  expect(c).toMatchObject({ rank: 2, pAdj: 0.08, reject: false });
});

it('rejects an invalid or undersized Holm family', () => {
  const one = { name: 'A', p: 0.01 };
  const pair = [one, { name: 'B', p: 0.02 }];
  expect(() => holmAdjust(pair, { familySize: 1 })).toThrow(/familySize/);
  expect(() => holmAdjust([one, one])).toThrow(/duplicate test names/);
  for (const p of [-0.1, 1.5, NaN])
    expect(() => holmAdjust([{ name: 'A', p }])).toThrow(/invalid p/);
  expect(() => holmAdjust([{ name: '', p: 0.5 }])).toThrow(/non-empty string name/);
  expect(() => holmAdjust([])).toThrow(/non-empty array/);
  for (const alpha of [0, 1]) expect(() => holmAdjust(pair, { alpha })).toThrow(/alpha/);
});
