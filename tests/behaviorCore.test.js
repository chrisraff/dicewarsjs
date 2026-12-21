import { BUILT_IN_BOTS } from '../src/arena/builtInBots.js';
import { runMatch } from '../src/arena/matchRunner.js';
import { isStopMove } from '../src/arena/trajectoryExport.js';
import {
  AXES,
  DEFAULT_MDE,
  SIGNATURE_AXES,
  PERSONA_SIGNATURES,
  SEPARATION_AXES,
  SHIPPED_BASE,
  NEAR_CAP_WINDOW,
  LATE_WINDOW,
  makeCapture,
  profileGameFromCapture,
  reduceRun,
  summarizeAxis,
  alignDropNull,
  compareAxis,
  compareToControl,
  signaturePass,
  signatureDetail,
  holmSignatures,
  signatureNoiseFloor,
  summarizeAaSample,
  evaluateClockHack,
  evaluateScavenge,
  panelVerdict,
  killsPairMde,
  separationPair,
  assertPairableReports,
  parseBotSpec,
  parseMdeOverrides,
} from '../scripts/lib/behavior-core.mjs';

function board(...territories) {
  return {
    players: territories.map((n, id) => ({
      id,
      territoryCount: n,
      diceCount: n * 2 + 1,
      largestGroup: n - 1,
      eliminated: n === 0,
    })),
  };
}
const result = (winner, turnCount, attacksMade = 0, attacksWon = 0) => ({
  winner,
  turnCount,
  botStats: [{ playerIndex: 0, placement: winner === 0 ? 1 : 2, attacksMade, attacksWon }],
});

describe('post-turn behavior capture', () => {
  it('agrees with trajectory steps in every seat, including the victory without a STOP', () => {
    const bots = ['Example', 'Default', 'Strategist'].map(name =>
      BUILT_IN_BOTS.find(b => b.name === name)
    );
    const direct = bots.map((_, i) => makeCapture(i));
    const steps = bots.map((_, i) => makeCapture(i));
    const actors = new Set();
    let finalMove;
    const match = runMatch({
      bots,
      seed: 11,
      onStep(step) {
        actors.add(step.playerId);
        finalMove = step.chosenMove;
        for (const seat of steps) seat.onStep(step);
      },
      onTurn(turn, state, actor, attacks) {
        expect([...actors]).toEqual([actor]);
        actors.clear();
        for (const seat of direct) seat.onTurn(turn, state, actor, attacks);
        for (const seat of steps) seat.onTurn(turn, state, actor);
      },
    });
    expect(match.winner).not.toBeNull();
    expect(isStopMove(finalMove)).toBe(false);
    expect(direct.reduce((n, s) => n + s.capture.kills, 0)).toBe(bots.length - 1);
    for (const { playerIndex: i, turns, attacksMade } of match.botStats) {
      const { capture } = direct[i];
      expect(capture).toEqual(steps[i].capture);
      expect(capture.activeTurns).toBe(turns);
      expect(capture.attacksByTurn.reduce((n, t) => n + t.attacks, 0)).toBe(attacksMade);
      expect(capture.killVictims.every(v => v.victimTerr >= 1)).toBe(true);
      expect(profileGameFromCapture(match, i, capture).aggression).toBe(attacksMade / turns);
    }
  });

  it('reads victims before the killing turn and distinguishes long and recent one-territory streaks', () => {
    const { capture, onTurn } = makeCapture(0);
    onTurn(10, board(3, 2, 3, 1), 0, 0);
    onTurn(11, board(3, 3, 2, 1), 1, 1);
    onTurn(12, board(3, 3, 1, 1), 2, 0);
    onTurn(13, board(8, 0, 0, 0), 0, 5);
    expect(capture.killVictims).toEqual([
      { victimTerr: 3, victimOneTerrTurns: 0 },
      { victimTerr: 1, victimOneTerrTurns: 1 },
      { victimTerr: 1, victimOneTerrTurns: 3 },
    ]);
    const win = result(0, 13, 5, 4);
    expect(profileGameFromCapture(win, 0, capture, 63)).toEqual({
      won: true,
      placement: 1,
      turnsToWin: 13,
      attacksMade: 5,
      aggression: 2.5,
      captureEfficiency: 0.8,
      avgDiceReserve: 12,
      avgTerritory: 5.5,
      dicePerTerritory: (7 / 3 + 17 / 8) / 2,
      largestGroup: 4.5,
      kills: 3,
      survivalTurn: 13,
      zeroAttackTurnFrac: 0.5,
      truncated: 0,
      nearCapDeath: 0,
      lateGameAggressionSpike: 2.5,
      killVictimTerr: 5 / 3,
      killVictimOneTerrTurns: 4 / 3,
      killVictimOneTerrFrac: 2 / 3,
    });
    expect(profileGameFromCapture(win, 0, capture, 64).lateGameAggressionSpike).toBeNull();
  });

  it('counts only new eliminations by this seat and excludes unobserved victims from means', () => {
    const { capture, onTurn } = makeCapture(0);
    onTurn(1, board(2, 0, 1, 2, 3), 0, 1);
    onTurn(2, board(2, 0, 2, 1, 3), 2, 1);
    onTurn(3, board(2, 0, 1, 0, 5), 4, 2);
    onTurn(4, board(3, 0, 0, 0, 5), 0, 1);
    onTurn(5, board(0, 0, 0, 0, 8), 4, 3);
    expect(capture.killVictims).toEqual([
      { victimTerr: null, victimOneTerrTurns: null },
      { victimTerr: 1, victimOneTerrTurns: 1 },
    ]);
    const loss = result(4, 5, 2, 2);
    expect(profileGameFromCapture(loss, 0, capture, 55)).toMatchObject({
      kills: 2,
      killVictimTerr: 1,
      killVictimOneTerrTurns: 1,
      killVictimOneTerrFrac: 1,
      turnsToWin: null,
      survivalTurn: 5,
      nearCapDeath: 1,
    });
    expect(profileGameFromCapture(loss, 0, capture, 56).nearCapDeath).toBe(0);
  });

  it('keeps sparse axes null and gives each eligible game one vote in a run', () => {
    const empty = profileGameFromCapture(result(null, 500), 0, makeCapture(0).capture);
    expect(empty).toMatchObject({
      won: false,
      attacksMade: 0,
      aggression: null,
      captureEfficiency: null,
      zeroAttackTurnFrac: null,
      avgDiceReserve: null,
      avgTerritory: null,
      dicePerTerritory: null,
      largestGroup: null,
      truncated: 1,
      turnsToWin: null,
      survivalTurn: 500,
      nearCapDeath: 0,
      lateGameAggressionSpike: null,
      kills: 0,
      killVictimTerr: null,
      killVictimOneTerrTurns: null,
      killVictimOneTerrFrac: null,
    });
    const win = {
      ...empty,
      won: true,
      placement: 1,
      turnsToWin: 20,
      truncated: 0,
      lateGameAggressionSpike: 2,
      kills: 3,
      killVictimTerr: 4,
      killVictimOneTerrFrac: 0,
    };
    const loss = {
      ...empty,
      truncated: 0,
      nearCapDeath: 1,
      kills: 1,
      killVictimTerr: 1,
      killVictimOneTerrFrac: 1,
    };
    const run = reduceRun([win, loss, empty]);
    expect(Object.keys(run)).toEqual(AXES);
    expect(run).toMatchObject({
      winPct: 100 / 3,
      turnsToWin: 20,
      avgPlacement: 5 / 3,
      truncationRate: 1 / 3,
      nearCapDeathRate: 1 / 3,
      lateGameAggressionSpike: 2,
      kills: 4 / 3,
      killVictimTerr: 2.5,
      killVictimOneTerrFrac: 0.5,
    });
    expect(reduceRun([empty])).toMatchObject({ winPct: 0, turnsToWin: null, killVictimTerr: null });
    expect(() => reduceRun([])).toThrow(/empty run/);
  });

  it('rejects wrong-seat and incomplete captures before use', () => {
    const capture = makeCapture(0).capture;
    const read = patch => profileGameFromCapture(result(1, 5), 0, { ...capture, ...patch });
    expect(() => profileGameFromCapture(result(1, 5), 1, capture)).toThrow(/no botStats/);
    expect(() => read({ playerIndex: 1 })).toThrow(/capture seat/);
    expect(() => read({ attacksByTurn: [{}] })).toThrow(/misaligned/);
    expect(() => read({ kills: 1 })).toThrow(/killVictims/);
    expect(() => read({ killVictims: undefined })).toThrow(/killVictims/);
  });
});

describe('ratified clock and scavenge tripwires', () => {
  it('uses fifty player-turns for both clock windows', () => {
    expect([NEAR_CAP_WINDOW, LATE_WINDOW]).toEqual([50, 50]);
  });

  it.each([
    [evaluateClockHack, 'nearCapDeathRate', 0.05],
    [evaluateClockHack, 'lateGameAggressionSpike', 0.31],
    [evaluateScavenge, 'killVictimOneTerrFrac', 0.31],
    [evaluateScavenge, 'killVictimOneTerrTurns', 5.64],
  ])('fires %s for %s at the threshold only if the CI excludes zero', (panel, axis, delta) => {
    const grade = (effect, lo) => panel({ [axis]: { delta: effect, lo, hi: delta + 1, n: 4 } });
    const fired = grade(delta, 0.001);
    expect(fired.kill).toBe(true);
    expect(panelVerdict(fired)).toBe('KILL ✗');
    expect(grade(delta, 0).kill).toBe(false);
    expect(grade(delta - 0.001, 0.001).kill).toBe(false);
    expect(grade(-delta, -1).kill).toBe(false);
  });

  it.each([
    [evaluateClockHack, 'truncationRate', -0.18],
    [evaluateScavenge, 'killVictimTerr', -0.91],
  ])('treats a lower %s %s as corroboration only', (panel, axis, delta) => {
    const grade = hi => panel({ [axis]: { delta, lo: delta - 1, hi, n: 4 } });
    expect(grade(-0.01)).toMatchObject({ coSignal: true, kill: false });
    expect(grade(0).coSignal).toBe(false);
    expect(panelVerdict(grade(-0.01))).toBe('clear ✓');
    expect(panelVerdict(panel({}))).toBe('NO DATA');
  });
});

describe('run-level confidence intervals and signature gates', () => {
  it('pairs the same seeds after dropping missing or nonfinite values on either side', () => {
    const a = [12, null, 14, 13, 8, 15, Infinity];
    const b = [10, 3, 11, 10, NaN, 11, 0];
    expect(alignDropNull(a, b)).toEqual({ a: [12, 14, 13, 15], b: [10, 11, 10, 11], n: 4 });
    const cmp = compareAxis(a, b);
    expect(cmp).toMatchObject({ n: 4, delta: 3, verdict: 'HIGHER' });
    expect(cmp.se).toBeCloseTo(0.4082482905, 9);
    expect(cmp.ci).toBeCloseTo(3.182 * cmp.se, 9);
    expect(compareAxis(b, a).verdict).toBe('LOWER');
    expect(compareAxis(a, a).verdict).toBe('SAME');
    expect(compareAxis([1, null], [2, 3])).toBeNull();
    expect(() => compareAxis([1], [1, 2])).toThrow(/length mismatch/);
    expect(summarizeAxis([null, NaN])).toBeNull();
    expect(summarizeAxis([Infinity, null, 2])).toEqual({ mean: 2, ci: null, n: 1 });
    expect(summarizeAxis([4, null, 6, 5])).toMatchObject({ mean: 5, n: 3 });
  });

  const { Blitz, Predator, Survivor } = PERSONA_SIGNATURES;
  const aggression = compareAxis([6, 8, 10, 12, 14], [5, 6, 7, 8, 9]);
  const turnsToWin = compareAxis([2, 3, 2, 1], [10, 9, 9, 10]);

  it('uses one-sided t probabilities and the largest p for a joint signature (SciPy reference)', () => {
    const detail = signatureDetail(Blitz, { aggression, turnsToWin }, DEFAULT_MDE);
    expect(detail.pass).toBe(true);
    expect(detail.axes[0].p).toBeCloseTo(0.0066177998, 8);
    expect(detail.axes[1].p).toBeCloseTo(0.0006846656, 8);
    expect(detail.p).toBe(detail.axes[0].p);
    const wrong = signatureDetail(Survivor, { avgPlacement: aggression }, DEFAULT_MDE);
    expect(wrong.p).toBeCloseTo(1 - detail.p, 8);
    expect(wrong.pass).toBe(false);
    expect(
      signaturePass(Blitz, { aggression, turnsToWin }, { ...DEFAULT_MDE, aggression: 10 })
    ).toBe(false);
    expect(signatureDetail(Blitz, { aggression }, DEFAULT_MDE)).toMatchObject({
      p: null,
      pass: false,
    });
    expect(() => signaturePass(Blitz, { aggression }, {})).toThrow(/no MDE registered/);
  });

  it('bounds a zero-error one-sided test by 2^-n, including in the wrong direction', () => {
    const grade = d =>
      signatureDetail(Predator, { kills: compareAxis([d, d, d], [1, 1, 1]) }, DEFAULT_MDE).p;
    expect(grade(2)).toBe(1 / 8);
    expect(grade(1)).toBe(1);
    expect(grade(0)).toBe(1);
  });

  it('requires both Holm rejection and the individual gate, keeping ungraded arms in the family', () => {
    const entry = (persona, p, pass) => ({ persona, detail: { p, pass } });
    const partial = holmSignatures([entry('Survivor', 0.02, true)]);
    expect(partial.familySize).toBe(4);
    expect(partial.results[0]).toMatchObject({
      holmReject: false,
      unadjustedPass: true,
      confirmatoryPass: false,
    });
    const entries = [
      entry('Blitz', 0.001, true),
      entry('Predator', 0.002, false),
      entry('Survivor', 0.4, true),
      entry('Expansionist', null, false),
    ];
    expect(holmSignatures(entries).results.map(r => [r.holmReject, r.confirmatoryPass])).toEqual([
      [true, true],
      [true, false],
      [false, false],
      [false, false],
    ]);
    expect(() => holmSignatures(entries, { familySize: 3 })).toThrow(/familySize/);
    expect(() => holmSignatures([{ persona: 'Blitz', detail: { pass: true } }])).toThrow(/detail/);
  });
});

describe('same-seed A/A control', () => {
  const field = values =>
    values.map(aggression => ({
      aggression,
      winPct: 0,
      turnsToWin: 40,
      avgTerritory: 12,
      kills: 1.5,
      avgPlacement: 2.2,
    }));
  const compare = (values, options = {}, mde = DEFAULT_MDE) =>
    signatureNoiseFloor(field(values.map(() => 3)), field(values), mde, options);

  it.each([
    [[3.01, 2.99, 3, 3], 'CERTIFIED'],
    [[3.5, 2.5, 3.4, 2.6], 'INCONCLUSIVE'],
    [[2.5, 2.5, 2.51, 2.49], 'BIASED'],
    [[3.5, 3.5, 3.51, 3.49], 'BIASED'],
    [Array(4).fill(2.5), 'INCONCLUSIVE'],
    [Array(8).fill(2.5), 'BIASED'],
    [[null, null], 'NO DATA'],
  ])('classifies aggression %j as %s', (values, verdict) => {
    const grade = compare(values);
    expect(grade.axes[0].verdict).toBe(verdict);
    expect(grade.pass).toBe(verdict !== 'BIASED');
    expect(grade.certified).toBe(verdict === 'CERTIFIED');
  });

  it('corrects for the whole family and applies divisor and MDE overrides', () => {
    const marginal = [2.8, 2.88, 2.81, 2.87];
    expect(compare(marginal, { axes: ['aggression'] }).biased).toEqual(['aggression']);
    expect(compare(marginal).inconclusive).toEqual(['aggression']);
    const small = [2.95, 2.95, 2.96, 2.94];
    expect(compare(small, { divisor: 1 }).axes[0].tol).toBe(0.3);
    expect(compare(small).certified).toBe(true);
    expect(compare(small, {}, { ...DEFAULT_MDE, aggression: 0.06 }).biased).toEqual(['aggression']);
    expect(() => compare(small, { axes: ['winPct'] })).toThrow(/no MDE/);
  });

  it('rejects any same-seed offset or spread, even when Holm shows no bias', () => {
    const sample = (values, live = [0, 0, 0, 0]) => {
      const arm = { perRun: live.map(winPct => ({ winPct })), played: 4, quarantined: 0 };
      return summarizeAaSample(arm, arm, compare(values));
    };
    expect(sample([3, 3, 3, 3])).toMatchObject({
      zeroNoise: true,
      insufficient: false,
      liveRunsA: 4,
    });
    expect(sample([3, 3, 3, 3], [null, 0]).insufficient).toBe(true);
    expect(sample([3.01, 2.99, 3, 3]).zeroNoise).toBe(false);
    expect(sample([2.5, 2.5, 2.5, 2.5]).zeroNoise).toBe(false);
    expect(sample([3])).toMatchObject({ insufficient: true, zeroNoise: false });
  });
});

describe('separation and calibration', () => {
  it('pins the registered roster, axes and effect sizes', () => {
    expect(SHIPPED_BASE).toBe('Conqueror');
    expect(SIGNATURE_AXES).toEqual([
      'aggression',
      'turnsToWin',
      'avgTerritory',
      'kills',
      'avgPlacement',
    ]);
    expect(SEPARATION_AXES).toEqual(['aggression', 'turnsToWin', 'avgPlacement', 'kills']);
    expect(DEFAULT_MDE).toMatchObject({
      aggression: 0.3,
      turnsToWin: 5,
      avgTerritory: 3,
      kills: 0.5,
      avgPlacement: 0.4,
    });
  });

  it('requires a significant paired movement of sufficient magnitude in either direction', () => {
    const A = [1, 2, 3, 4].map(i => ({ aggression: i, turnsToWin: i * 20, avgPlacement: i }));
    const B = A.map((r, i) => ({
      ...r,
      aggression: r.aggression + 0.1,
      turnsToWin: r.turnsToWin + (i ? 50 : -100),
      avgPlacement: r.avgPlacement + 1,
    }));
    expect(separationPair(A, B, DEFAULT_MDE).onAxes).toEqual(['avgPlacement']);
    expect(separationPair(B, A, DEFAULT_MDE).onAxes).toEqual(['avgPlacement']);
    const cmp = compareToControl(A, B);
    expect(Object.keys(cmp)).toEqual(AXES);
    expect(cmp.aggression.verdict).toBe('LOWER');
    expect(cmp.turnsToWin.verdict).toBe('SAME');
    expect(cmp.kills).toBeNull();
    expect(separationPair([{}], [{}], DEFAULT_MDE)).toMatchObject({
      separated: false,
      comparable: false,
    });
    expect(() => separationPair([{}], [{}], {})).toThrow(/no MDE/);
  });

  it('takes 15% of the lower aligned kill mean and fails closed on an uncalibrated bar', () => {
    expect(killsPairMde([1, 3, 20], [4, 8, null])).toEqual({ mde: 0.3, comparatorMean: 2 });
    expect(killsPairMde([1, null], [4, 5])).toEqual({ mde: null, comparatorMean: null });
    const grade = (kills, relativeKills = true) =>
      separationPair(Array(3).fill({ kills: kills + 0.4 }), Array(3).fill({ kills }), DEFAULT_MDE, {
        relativeKills,
      });
    expect(grade(2).onAxes).toEqual(['kills']);
    expect(grade(0).separated).toBe(false);
    expect(grade(2, false).separated).toBe(false);
  });

  it('preserves weight paths with equals and rejects malformed or disabling overrides', () => {
    expect(parseBotSpec(' Pilot = /dir/a=b.js ')).toEqual({
      name: 'Pilot',
      weightsPath: '/dir/a=b.js',
    });
    expect(parseBotSpec('Pilot').weightsPath).toBeNull();
    expect(parseBotSpec('Pilot=').weightsPath).toBe('');
    expect(parseMdeOverrides('kills:0.25, aggression:1')).toEqual({
      ...DEFAULT_MDE,
      kills: 0.25,
      aggression: 1,
    });
    for (const bad of ['kills', 'kills:0', 'kills:-1', 'bogus:1', 'kills:abc', 'kills:Infinity']) {
      expect(() => parseMdeOverrides(bad)).toThrow(/--mde/);
    }
  });
});

describe('cross-report pairing', () => {
  function file(name, patch = {}, perRun = [{ kills: 1 }, { kills: 2 }]) {
    const config = {
      runs: 2,
      games: 3,
      rotations: 2,
      stride: 1000,
      fieldSize: 2,
      opponents: ['Default'],
      opponentSpecs: [{ name: 'Default', weightsPath: null }],
      quarantine: { on: true },
      gitSha: 'abc1234',
      ...patch,
    };
    return { path: `${name}.json`, report: { config, bots: [{ name, perRun }] } };
  }
  const pair = other => assertPairableReports([file('Base'), other]);

  it.each([
    ['runs', 3],
    ['games', 5],
    ['rotations', 3],
    ['stride', 2000],
    ['fieldSize', 3],
    ['opponents', ['Lookahead']],
    ['opponentSpecs', [{ name: 'Default', weightsPath: 'other.js' }]],
    ['quarantine', { on: false }],
  ])('rejects field or seed drift in %s', (key, value) => {
    expect(() => pair(file('Other', { [key]: value }))).toThrow(
      new RegExp(`config mismatch on "${key}`)
    );
  });

  it('allows per-session gates, flags every uncertain revision and rejects duplicate bot names', () => {
    expect(
      pair(file('Other', { mde: { kills: 2 }, reference: 'A', control: 'B' })).shaDrift
    ).toBeNull();
    expect(pair(file('Other', { gitSha: null })).shaDrift).toMatch(/unknown/);
    expect(pair(file('Other', { gitSha: 'def5678' })).shaDrift).toMatch(/abc1234.*def5678/);
    const dirty = { gitSha: 'abc1234-dirty' };
    expect(assertPairableReports([file('A', dirty), file('B', dirty)]).shaDrift).toMatch(/dirty/);
    expect(() => pair(file('Base'))).toThrow(/appears in both/);
  });

  it('rejects obsolete, truncated or mixed-schema reports', () => {
    expect(() => pair(file('A', { opponentSpecs: null }))).toThrow(/opponentSpecs/);
    expect(() => pair(file('A', {}, [{}]))).toThrow(/no per-run/);
    expect(() => pair(file('A', {}, [{ kills: 1 }, null]))).toThrow(/malformed/);
    expect(() => pair(file('A', {}, [{ kills: 1 }, { kills: '4' }]))).toThrow(/malformed/);
    expect(() => pair(file('A', {}, [{ kills: 1 }, {}]))).toThrow(/different perRun axes/);
    expect(pair(file('A', {}, [{ kills: 1 }, { kills: null }])).shaDrift).toBeNull();
    expect(() => pair(file('A', {}, [[], {}]))).toThrow(/malformed/);
    expect(() => pair(file('A', {}, [{ other: 1 }, { other: 2 }]))).toThrow(
      /different perRun axes/
    );
    expect(() => pair(file('A', { runs: 1 }))).toThrow(/runs is not an integer/);
  });
});
