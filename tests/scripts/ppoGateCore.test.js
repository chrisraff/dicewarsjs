import { BUILT_IN_BOTS } from '../../src/arena/builtInBots.js';
import { reportBotErrors, shouldAbort } from '../../src/arena/botErrorReport.js';
import {
  DEFAULT_CANDIDATE_NAME,
  buildGateField,
  classifyGate,
  missingWeightsHelp,
  pairedDelta,
  runGateSweep,
  sweepPlan,
  verdictLine,
} from '../../scripts/lib/ppo-gate-core.mjs';

it('judges the paired difference of each seed block, with a strict zero boundary', () => {
  const delta = pairedDelta([20, 22, 24], [18, 20, 22]);
  expect(delta).toEqual({ mean: 2, ci: 0, lo: 2, hi: 2 });
  expect(classifyGate(delta)).toBe('BEAT');
  expect(verdictLine('BEAT', delta)).toContain('+2.0 ± 0.0');
  expect(classifyGate(pairedDelta([18, 20, 22], [20, 22, 24]))).toBe('BEHIND');
  expect(verdictLine('BEHIND', { mean: -2, ci: 0 })).toContain('-2.0');
  for (const [lo, hi] of [
    [-1, 2],
    [0, 2],
    [-2, 0],
  ])
    expect(classifyGate({ lo, hi })).toBe('TIE');
  expect(() => pairedDelta([1], [])).toThrow(/length mismatch/);
  expect(() => pairedDelta([1], [2])).toThrow(/>= 2 runs/);
});

it('keeps the frozen PPO baseline and seats a separate checkpoint bar immediately before the candidate', () => {
  const candidate = () => null;
  const build = (...args) => buildGateField(BUILT_IN_BOTS, candidate, ...args);
  const base = [
    'Example',
    'Default',
    'Defensive',
    'Adaptive',
    'Strategist',
    'Lookahead',
    'Expectimax',
    'PPO',
  ];
  const names = field => field.map(b => b.name);
  expect(names(build(DEFAULT_CANDIDATE_NAME))).toEqual([...base, 'Candidate']);
  const bar = vi.fn();
  const extra = build('Trial', 'Other', bar);
  expect(names(extra)).toEqual([...base, 'Other', 'Trial']);
  expect(extra.slice(-2).map(b => b.fn)).toEqual([bar, candidate]);
  expect(() => build('Trial', 'Other')).toThrow(/missing/);
  for (const args of [['PPO'], ['Trial', 'PPO', bar], ['Other', 'Other', bar]]) {
    expect(() => build(...args)).toThrow(/collides/);
  }
  expect(missingWeightsHelp('trial.js')).toMatch(/trial\.js.*--no-packed.*ppo:gate -- --weights/s);
});

const field = ['A', 'B', 'C'].map(name => ({ name }));
function match({ bots }) {
  return {
    winnerName: bots[0].name,
    turnCount: 15,
    botStats: bots.map(({ name }, i) => ({
      name,
      placement: i + 1,
      turns: 5,
      ...(name === 'A'
        ? { attacksMade: 0, attacksWon: 0, errors: 5, invalidMoves: 2, maxMovesHit: 1 }
        : { attacksMade: 10, attacksWon: 5, errors: 0, invalidMoves: 0, maxMovesHit: 0 }),
    })),
  };
}
function sweep(overrides) {
  return runGateSweep({
    field,
    matchFn: match,
    runs: 1,
    gamesPerRun: 6,
    tallyNames: ['A', 'C'],
    ...overrides,
  });
}

it('plays complete rotations, offsets independent seeds and tallies references without adding seats', async () => {
  expect(sweepPlan(9, 150)).toEqual({ seedsPerRun: 17, gamesPerRunActual: 153, stride: 1_000_000 });
  expect(sweepPlan(9, 1).gamesPerRunActual).toBe(9);
  expect(sweepPlan(4, 4000).stride).toBe(4_000_000);
  const calls = [];
  const onRunComplete = vi.fn();
  const result = await sweep({
    runs: 2,
    seedBase: 5,
    onRunComplete,
    matchFn: args => {
      calls.push([args.seed, args.bots.map(b => b.name).join(''), args.recordHistory]);
      return match(args);
    },
  });
  expect(calls).toEqual(
    [5000001, 5000002, 6000001, 6000002].flatMap(seed =>
      ['ABC', 'CAB', 'BCA'].map(order => [seed, order, false])
    )
  );
  expect(onRunComplete.mock.calls).toEqual([
    [1, 2],
    [2, 2],
  ]);
  expect(result).toMatchObject({
    games: 12,
    attempts: 12,
    failedGames: 0,
    totalTurns: 180,
    stalemates: 0,
  });
  const sample = {
    winPct: [(1 / 3) * 100, (1 / 3) * 100],
    avgPlacement: [2, 2],
    top2Pct: [(2 / 3) * 100, (2 / 3) * 100],
  };
  expect(result.perRun).toEqual({
    A: { ...sample, attackWinRate: [0, 0] },
    C: { ...sample, attackWinRate: [0.5, 0.5] },
  });
  expect(result.errorTotals.A).toEqual({
    errors: 60,
    invalidMoves: 24,
    turns: 60,
    attacks: 0,
    maxMovesHit: 12,
  });
  const flagged = reportBotErrors(
    Object.entries(result.errorTotals).map(([name, totals]) => ({ name, ...totals })),
    { warn: vi.fn() }
  );
  expect(flagged).toMatchObject([{ name: 'A', errorFraction: 1 }]);
});

it('counts only completed games in the denominator and reports the failed seat and seed', async () => {
  const err = new Error('failed');
  const onMatchError = vi.fn();
  const matchFn = vi
    .fn(match)
    .mockImplementationOnce(() => {
      throw err;
    })
    .mockImplementationOnce(args => ({ ...match(args), winnerName: null }));
  const result = await sweep({ matchFn, onMatchError });
  expect(onMatchError).toHaveBeenCalledWith({ seed: 1, rotation: 0, error: err });
  expect(result).toMatchObject({ attempts: 6, games: 5, failedGames: 1, stalemates: 1 });
  expect(result.perRun.A.winPct).toEqual([20]);
});

it('aborts above half after five attempts and refuses to grade empty or incomplete results', async () => {
  expect(shouldAbort(4, 4)).toBe(false);
  expect(shouldAbort(3, 6)).toBe(false);
  expect(shouldAbort(3, 5)).toBe(true);
  const fail = () => {
    throw new Error('failed');
  };
  await expect(sweep({ matchFn: fail })).rejects.toThrow(/5\/5/);
  await expect(sweep({ matchFn: fail, gamesPerRun: 1 })).rejects.toThrow(/completed 0/);
  await expect(sweep({ matchFn: () => ({ botStats: [] }) })).rejects.toThrow(/missing/);
  await expect(sweep({ seedBase: NaN })).rejects.toThrow(/seedBase/);
  await expect(sweep({ tallyNames: ['outsider'] })).rejects.toThrow(/not in the field/);
});
