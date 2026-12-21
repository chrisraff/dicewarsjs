import { expectedScore, updateEloRatings } from '../../src/arena/elo.js';

const rate = (...ratings) => updateEloRatings(ratings.map((elo, i) => ({ name: String(i), elo })));

it('shares K across all finishing pairs and preserves input order', () => {
  expect(rate(1200, 1200, 1200)).toEqual([
    { name: '0', elo: 1216, delta: 16 },
    { name: '1', elo: 1200, delta: 0 },
    { name: '2', elo: 1184, delta: -16 },
  ]);
  expect(rate(1274)).toEqual([{ name: '0', elo: 1274, delta: 0 }]);
  expect(rate()).toEqual([]);
});

it('pays more for an upset and honors custom K', () => {
  expect(expectedScore(1400, 1200)).toBeCloseTo(0.75975, 4);
  expect(rate(1200, 1400).map(p => p.delta)).toEqual([24, -24]);
  expect(rate(1400, 1200).map(p => p.delta)).toEqual([8, -8]);
  expect(updateEloRatings([{ elo: 1200 }, { elo: 1200 }], 40).map(p => p.delta)).toEqual([20, -20]);
  for (const invalid of [NaN, Infinity, '1200'])
    expect(() => rate(1200, invalid)).toThrow(/Invalid ELO/);
});
