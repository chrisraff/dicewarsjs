import { COUNT, DEFAULT_OPPONENTS, league } from './ppo-league-fixture.js';

it('cycles the fixed field by slot, regardless of seed, until snapshots arrive', () => {
  const lg = league();
  const { opponents, drawn } = lg.draw(1);
  expect(opponents.map(o => o.name)).toEqual([
    'Lookahead@0',
    'Strategist@1',
    'Expectimax@2',
    'BC@3',
    'Defensive@4',
    'Lookahead@5',
  ]);
  const ids = [...DEFAULT_OPPONENTS.split(','), 'ai_lookahead'];
  expect(opponents.map(o => o.id)).toEqual(ids);
  expect(drawn).toEqual(ids.map((id, i) => ({ id, kind: 'baseline', seat: i + 1 })));
  expect(Object.isFrozen(opponents)).toBe(true);
  expect(() => {
    opponents[0].name = 'tampered';
  }).toThrow(TypeError);
  expect(lg.draw(999_999)).toEqual({ opponents, drawn });
});

it.each([3, 6, 7])('fills %i seats with a single bot ahead of a last-seat learner', count => {
  const { opponents, drawn } = league(null, {
    baselineCsv: 'ai_bc',
    count,
    learnerSeat: count,
  }).draw(0);
  expect(opponents.map(o => o.name)).toEqual(Array.from({ length: count }, (_, i) => `BC@${i}`));
  expect(drawn.map(d => d.seat)).toEqual(Array.from({ length: count }, (_, i) => i));
});

it('credits board seats, combining repeated ids and half wins while ignoring truncations', () => {
  const lg = league(null, { learnerSeat: 3 });
  const { drawn } = lg.draw(0);
  expect(drawn.map(d => d.seat)).toEqual([0, 1, 2, 4, 5, 6]);
  expect(lg.stats().decisiveRate).toBe(0);
  expect(lg.winRate('unseen')).toBe(0);
  lg.recordResult(drawn, { truncated: true, seatBeat: [1, 1, 1, null, 1, 1, 1] });
  expect(lg.stats().bookSize).toBe(0);
  lg.recordResult(drawn, { seatBeat: [1, 0, 0.5, null, 0, 1, 0] });
  expect(DEFAULT_OPPONENTS.split(',').map(lg.winRate)).toEqual([0.5, 0, 0.5, 0, 1]);
  lg.recordResult(drawn, { seatBeat: [0, 1, 0, null, 0, 0, 0] });
  expect(lg.winRate('ai_strategist')).toBe(0.5);
  expect(lg.winRate('ai_lookahead')).toBe(0.25);
  expect(lg.stats()).toMatchObject({
    bookSize: 5,
    decisiveGames: 2,
    truncatedGames: 1,
    decisiveRate: 2 / 3,
    episodeCount: 3,
  });
});

it('warns once about missing pairwise results and stops at ten', () => {
  const lg = league();
  const { drawn } = lg.draw(0);
  const skip = () => lg.recordResult(drawn, { truncated: false });
  const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  try {
    for (let i = 1; i < 10; i++) skip();
    expect(skip).toThrow(/collapsed to uniform/);
    expect(stderr).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/no seatBeat/));
    expect(lg.stats()).toMatchObject({ bookSize: 0, decisiveGames: 10, noSeatBeatGames: 10 });
  } finally {
    stderr.mockRestore();
  }
});

it('rejects invalid pairwise results before crediting a win', () => {
  const lg = league();
  const { drawn } = lg.draw(0);
  for (const value of [2, NaN]) {
    expect(() => lg.recordResult(drawn, { seatBeat: [null, value] })).toThrow(
      /outside \{0,0\.5,1\}/
    );
  }
  expect(lg.stats().bookSize).toBe(0);
});

it('rejects empty or unknown opponents, including ids beyond the fixed field', () => {
  expect(() => league(null, { baselineCsv: ' , ' })).toThrow(/empty list/);
  expect(() => league(null, { baselineCsv: 'ai_bad' })).toThrow(/Unknown opponent bot id/);
  expect(() => league(null, { baselineCsv: 'ai_bc,ai_bad', count: 1 })).toThrow(
    /Unknown opponent bot id "ai_bad"/
  );
});

it.each([
  ['count', [0, -1, 6.5]],
  ['learnerSeat', [-1, COUNT + 1, 0.5]],
  ['poolCap', [0, 0.5]],
  ['reserveBaselines', [-1, 2.5]],
  ['pfspK', [-1, NaN, Infinity]],
  ['pfspEpsilon', [0, -0.1, 1.5, NaN, Infinity]],
])('rejects invalid %s', (key, values) => {
  for (const value of values) expect(() => league(null, { [key]: value })).toThrow(key);
});
