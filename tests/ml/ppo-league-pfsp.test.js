import { COUNT, league, leagueWithPool } from './ppo-league-fixture.js';

it('preserves the seeded mix of distinct baselines and sampled snapshots around the learner', async () => {
  const lg = await leagueWithPool([100, 200, 300, 400], { learnerSeat: 3 });
  const field = lg.draw(7);
  const { opponents, drawn } = field;
  // A seed from the original sampler. Reordering either shuffle changes the whole run.
  expect(drawn.map(d => d.id)).toEqual([
    'snap-300',
    'ai_lookahead',
    'snap-300',
    'snap-200',
    'ai_strategist',
    'ai_defensive',
  ]);
  expect(drawn.map(d => d.seat)).toEqual([0, 1, 2, 4, 5, 6]);
  expect(opponents).toHaveLength(COUNT);
  opponents.forEach(({ id, name, fn }, i) => {
    expect(drawn[i]).toMatchObject({ id, kind: id.startsWith('snap-') ? 'snapshot' : 'baseline' });
    expect(name.endsWith(`@${i}`)).toBe(true);
    expect(typeof fn).toBe('function');
  });
  expect(lg.draw(8).drawn).not.toEqual(drawn);
  expect(lg.draw(7)).toEqual(field);
});

it.each([
  [{ reserveBaselines: 0 }, 0],
  [{ reserveBaselines: 10 }, 4],
  [{ baselineCsv: 'ai_bc' }, 0],
  [{ baselineCsv: 'ai_lookahead,ai_bc,ai_lookahead' }, 1],
])('reserves only distinct non-BC baselines for %j', async (options, count) => {
  const lg = await leagueWithPool([100, 200], options);
  const { drawn } = lg.draw(7);
  expect(drawn.filter(d => d.kind === 'baseline')).toHaveLength(count);
  expect(drawn.filter(d => d.kind === 'snapshot')).toHaveLength(COUNT - count);
  expect(drawn.some(d => d.id === 'ai_bc')).toBe(false);
});

it('requires a free snapshot seat only when given a manifest', () => {
  expect(() => league('manifest.json', { count: 3 })).toThrow(/can never seat a PFSP snapshot/);
  expect(() => league('manifest.json', { count: 3, reserveBaselines: 2 })).not.toThrow();
  expect(league(null, { count: 3 }).draw(0).drawn).toHaveLength(3);
});

// Credit a win against snap-200, leaving snap-100 unplayed and at full weight.
async function sampledIds(options, mastered = false) {
  const lg = await leagueWithPool([100, 200], { reserveBaselines: 0, ...options });
  lg.recordResult(
    [
      { id: 'snap-200', seat: 1 },
      { id: 'snap-100', seat: 2 },
    ],
    {
      seatBeat: [null, 1, mastered ? 1 : null],
    }
  );
  const ids = [];
  for (let seed = 0; seed < 400; seed++) {
    for (const { id } of lg.draw(seed).drawn) ids.push(id);
  }
  return ids;
}

it('samples harder opponents more often while retaining a floor for mastered opponents', async () => {
  const ids = await sampledIds({});
  const wins = sample => sample.filter(id => id === 'snap-200').length;
  expect(ids).toHaveLength(400 * COUNT);
  expect(wins(ids)).toBeGreaterThan(0);
  expect(ids.length - wins(ids)).toBeGreaterThan(20 * wins(ids));
  expect(ids).toEqual(await sampledIds({ pfspEpsilon: 0.05, pfspK: 2 }));
  expect(wins(await sampledIds({ pfspEpsilon: 0.5 }))).toBeGreaterThan(wins(ids));
  expect(wins(await sampledIds({ pfspK: 4 }))).toBeLessThan(wins(await sampledIds({ pfspK: 1 })));
});

it.each([2, 400])('samples both mastered snapshots even at pfspK=%i', async pfspK => {
  // At k=400 the positive weight floor underflows to zero.
  const ids = await sampledIds({ pfspK }, true);
  expect(new Set(ids)).toEqual(new Set(['snap-100', 'snap-200']));
  expect(ids).toHaveLength(400 * COUNT);
});

it('books repeated seats under one snapshot id', async () => {
  const lg = await leagueWithPool([100], { reserveBaselines: 0 });
  lg.recordResult(lg.draw(7).drawn, { seatBeat: [null, 1, 1, 1, 0, 0, 0] });
  expect(lg.winRate('snap-100')).toBe(0.5);
  expect(lg.stats().bookSize).toBe(1);
});
