import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runScript, scratchDir } from '../helpers/script.js';
import { pairedDelta } from '../../scripts/lib/ppo-gate-core.mjs';
import {
  analyzeCurve,
  buildMeta,
  gradeCheckpoint,
  metaMismatches,
  parseIndex,
  planCurveWork,
  pointLine,
  readStrengthRows,
  renderAnalysis,
  testsAbove,
  testsBelow,
  toCsv,
  writeRowsAtomic,
} from '../../scripts/lib/strength-curve-core.mjs';

const evalDir = scratchDir();
const checkpoint = step => ({ id: `eval-${step}`, step, weights: 'model.mjs' });
const failed = { id: 'eval-3', step: 3, status: 'parity-failed', error: 'bad fixture' };
const knobs = { runs: 2, games: 4, seedBase: 0 };

it('recovers a partial index and resumes by step, including permanent failures and trainer rollbacks', () => {
  const index = [
    checkpoint(7),
    ...[1, 2, 3, 4, 5, 6].map(checkpoint),
    { ...checkpoint(7), id: 'latest' },
    {},
  ];
  const { rows, warnings } = parseIndex(`${index.map(r => JSON.stringify(r)).join('\n')}\n{`);
  expect(warnings).toHaveLength(3);
  expect(rows.at(-1).id).toBe('latest');
  const stale = checkpoint(99);
  const kept = [point(1, 20), failed];
  expect(
    planCurveWork({ indexRows: rows, existingRows: [...kept, stale], everyN: 2, maxPoints: 1 })
  ).toEqual({
    kept,
    dropped: [stale],
    eligibleSteps: [1, 3, 5, 7],
    skippedBySubsample: [2, 4, 6].map(checkpoint),
    toGrade: [checkpoint(5)],
    deferred: [rows.at(-1)],
  });
});

function point(step, delta, avgPlacement = 5) {
  // Identical within-run noise cancels under pairing. The 95% CI is about ±1.3.
  const candidate = [delta + 9, delta + 11, delta + 10, delta + 10];
  const Lookahead = [10, 10, 10, 10];
  return {
    id: `eval-${step}`,
    step,
    status: 'ok',
    avgPlacement,
    winPct: delta + 10,
    verdictVsLook: 'BEAT',
    perRunWin: { candidate, Lookahead },
    deltaVsLook: pairedDelta(candidate, Lookahead),
  };
}

it('applies the one-sided threshold, including constant and undersized samples', () => {
  expect(testsBelow([-8, -7, -9, -8])).toBe(true);
  expect(testsBelow([-8, -7, -9, -8], -10)).toBe(false);
  expect(testsBelow([-8])).toBe(false);
  expect(testsAbove([8, 7, 9, 8])).toBe(true);
  expect(testsAbove([5, 5], 5)).toBe(false);
  expect(testsBelow([-5, -5])).toBe(true);
});

it('discounts the running peak, reports a regression once and keeps the full ongoing slump', () => {
  const rows = [point(1, 20), point(2, 21), point(3, 20), point(4, 9), point(5, 8), point(6, 8)];
  expect(analyzeCurve(rows.slice(0, 4)).regressions).toEqual([]);
  const report = analyzeCurve(rows.reverse());
  expect(report).toMatchObject({
    best: { step: 2 },
    ties: [1, 3],
    regressions: [{ steps: [4, 5], refStep: 2, endStep: 5 }],
    activeSlump: { steps: [4, 5, 6], refStep: 2 },
  });
  const text = renderAnalysis(report, {
    tbHint: 'tb/progress-*.csv',
    knobs: { runs: 120, seedBase: 7 },
  }).join('\n');
  expect(text).toMatch(
    /winner's curse.*REGRESSION.*tb\/progress.*Confirmation protocol.*ppo:gate.*--seedbase 127 --runs 240/s
  );
});

it('breaks both detection windows at failed, unsynced or unpaired grades', () => {
  const rows = [point(1, 20), point(2, 5), point(4, 5), point(5, 20)];
  const noTrend = { regressions: [], plateauStep: null, activeSlump: null };
  expect(analyzeCurve(rows)).toMatchObject({ regressions: [{ steps: [2, 4] }], plateauStep: 1 });
  expect(analyzeCurve([...rows, failed])).toMatchObject({ ...noTrend, failedPoints: 1 });
  expect(analyzeCurve(rows, { indexSteps: [1, 2, 3, 4, 5] })).toMatchObject(noTrend);
  expect(
    analyzeCurve([point(1, 10), point(2, 10), { ...point(3, 10), perRunWin: {} }, point(4, 10)])
  ).toMatchObject(noTrend);
  expect(renderAnalysis(analyzeCurve([failed]))).toEqual(['Curve: 0 graded point(s) + 1 failed']);
});

it('reports a three-point plateau and descriptive placement drift only when wins flatten', () => {
  const rows = [point(1, 10), point(2, 10), point(3, 10, 4.6), point(4, 10, 4.5)];
  const report = analyzeCurve(rows);
  expect(renderAnalysis(report).join('\n')).toMatch(/Plateau onset.*Divergence flag/s);
  expect(report).toMatchObject({
    plateauStep: 1,
    divergence: { placementGain: 0.45, winDeltaGain: 0 },
  });
  expect(analyzeCurve([...rows.slice(0, 3), point(4, 18, 4.5)])).toMatchObject({
    plateauStep: null,
    divergence: null,
  });
});

const broken = () => {
  throw new Error('bad checkpoint');
};
function grade(overrides = {}, indexRow = checkpoint(5)) {
  const deps = {
    builtInBots: ['Lookahead', 'PPO', 'Default'].map(name => ({ name, fn: () => null })),
    matchFn: ({ bots }) => ({
      winnerName: bots[0].name,
      botStats: bots.map(({ name }, i) => ({ name, placement: i + 1 })),
    }),
    supportedEncodingVersions: [2, 3],
    loadPolicy: () => ({ policy: { encodingVersion: 3 }, parity: 1e-6, params: 42 }),
    makeBot: () => () => null,
    ...overrides,
  };
  return gradeCheckpoint({
    indexRow,
    evalDir,
    knobs,
    gitSha: 'abc1234',
    refNames: ['PPO', 'Default'],
    deps,
  });
}

beforeAll(() => {
  writeFileSync(join(evalDir, 'model.mjs'), 'export const BC_POLICY={encodingVersion:3}');
  writeFileSync(join(evalDir, 'old.mjs'), 'export const BC_POLICY={encodingVersion:1}');
});

it('retries missing artifacts but records individual parity and sweep failures with provenance', async () => {
  const pending = await grade(
    { loadPolicy: broken },
    { ...checkpoint(1), weights: 'absent', fixture: 'pending' }
  );
  expect(pending).toEqual({
    kind: 'not-synced',
    missing: [join(evalDir, 'absent'), join(evalDir, 'pending')],
  });
  const provenance = { gitSha: 'abc1234', weightsSha256: expect.stringMatching(/^[0-9a-f]{64}$/) };
  // A module that cannot load at all must remain a checkpoint-local failure.
  writeFileSync(join(evalDir, 'unreadable.mjs'), 'throw new Error("incomplete export")');
  const parity = await grade(
    { loadPolicy: broken },
    { ...checkpoint(2), weights: 'unreadable.mjs' }
  );
  expect(pointLine(parity.row)).toContain('parity-failed: bad checkpoint');
  expect(parity.row).toMatchObject({
    ...provenance,
    status: 'parity-failed',
    error: 'bad checkpoint',
  });
  const sweep = await grade({ matchFn: broken });
  expect(sweep.row).toMatchObject({
    ...provenance,
    status: 'sweep-failed',
    params: 42,
    parity: 1e-6,
  });
});

it('distinguishes a run-wide version failure from a width failure even if loading fails first', async () => {
  const versionError = { kind: 'encoding-abort', version: 1, reason: 'unsupported-version' };
  expect(
    await grade({ loadPolicy: broken }, { ...checkpoint(2), weights: 'old.mjs' })
  ).toMatchObject(versionError);
  expect(await grade({ loadPolicy: () => ({ policy: { encodingVersion: 1 } }) })).toEqual(
    versionError
  );
  expect(await grade({ makeBot: broken })).toMatchObject({
    kind: 'encoding-abort',
    version: 3,
    reason: 'incompatible-widths',
  });
});

it('tallies extra references within the same rotations and warns about lost games', async () => {
  const { row } = await grade({}, { ...checkpoint(5), createdAt: '2026-07-01' });
  expect(row).toMatchObject({
    status: 'ok',
    games: 8,
    indexCreatedAt: '2026-07-01',
    gitSha: 'abc1234',
    perRunWin: { candidate: [25, 25], Lookahead: [25, 25], PPO: [25, 25], Default: [25, 25] },
    perRunPlacement: [2.5, 2.5],
    verdictVsLook: 'TIE',
    verdictVsPPO: 'TIE',
    extraRefs: { Default: { verdict: 'TIE' } },
  });
  expect(pointLine(row)).not.toContain('games failed');
  expect(pointLine({ ...row, failedGames: 2 })).toContain('2/10 games failed');
});

it('allows SHA drift but rejects changes to samples, seat order, encoding or references', () => {
  const settings = {
    knobs,
    baseFieldNames: ['A', 'B'],
    refNames: ['PPO'],
    encodingVersion: 3,
    gitSha: 'old',
  };
  const base = buildMeta(settings);
  const next = buildMeta({
    ...settings,
    knobs: { ...knobs, seedBase: 1 },
    baseFieldNames: ['B', 'A'],
    refNames: [],
    encodingVersion: 2,
  });
  const { hard } = metaMismatches(base, next);
  expect(hard.map(s => s.split(':')[0])).toEqual([
    'knobs.seedBase',
    'fieldHash',
    'encodingVersion',
    'refNames',
  ]);
  expect(metaMismatches(base, { ...base, gitSha: 'new' })).toEqual({
    hard: [],
    gitShaDrift: 'old -> new',
  });
});

it('round-trips rows, warns on torn lines and leaves failed CSV cells blank', () => {
  const path = join(evalDir, 'roundtrip.jsonl');
  const rows = [failed, point(1, 5)];
  writeRowsAtomic(path, rows);
  writeFileSync(path, '{"torn', { flag: 'a' });
  const result = readStrengthRows(path);
  expect(result.rows).toEqual(rows);
  expect(result.warnings).toHaveLength(1);
  expect(toCsv(rows)).toMatch(/^id,step,status,winPct.*\neval-1,1,ok,.*\neval-3,3,parity-failed,,/);
});

it('retains previous grades when the pulled index is unreadable, then honors a real rollback', () => {
  const index = join(evalDir, 'index.jsonl');
  const output = join(evalDir, 'strength.jsonl');
  const cli = ['--eval-dir', evalDir, '--runs', '2', '--games', '4'];
  const rows = [point(1, 15), failed];
  writeRowsAtomic(output, rows);
  writeFileSync(index, '{');
  expect(runScript('ppo-strength-curve', cli, 1).stderr).toMatch(/no parseable rows/);
  expect(readStrengthRows(output).rows).toEqual(rows);
  writeFileSync(index, JSON.stringify(checkpoint(1)));
  expect(runScript('ppo-strength-curve', cli).stderr).toMatch(/dropping 1/);
  expect(readStrengthRows(output).rows).toEqual([rows[0]]);
  writeFileSync(index, '');
  expect(runScript('ppo-strength-curve', cli, 1).stderr).toMatch(/dropping 1/);
  expect(readFileSync(output, 'utf8')).toBe('');
});
