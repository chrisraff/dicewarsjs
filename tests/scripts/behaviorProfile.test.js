import { spawnSync } from 'node:child_process';
import { copyFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { AXES } from '../../scripts/lib/behavior-core.mjs';
import { behaviorDir, runBehavior } from '../helpers/behaviorCli.js';

const dir = behaviorDir();
it.each([
  ['--mde aggression:0', /positive number/],
  ['--mde bogus:1', /not a known axis/],
  ['--runs 1', /Invalid --runs/],
  ['--games 1.5', /Invalid --games/],
  ['--bots Conqueror --control Conqueror=other.js', /Conflicting policies/],
  ['--bots Missing', /Unknown bot/],
  ['--bots Blitz=', /empty path/],
  ['--bots Lookahead', /also appear in --opponents/],
  ['--opponents Default,Default', /duplicate names/],
  ['--holm-family 2.5', /Invalid --holm-family/],
  ['--holm-family 3', /below the registered family size \(4/],
])('profile rejects %s before sweeping', (args, message) => {
  expect(runBehavior('profile', args, 1).stderr).toMatch(message);
});

it('uses the escalated Holm family and pairs the live report with its control', () => {
  const { report, stderr } = runBehavior(
    'profile',
    '--bots Survivor --opponents Default,Example --reference Default --runs 2 --games 1 --holm-family 5'
  );
  const [survivor, control] = report.bots;
  expect(report.config.generatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  const git = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' });
  if (git.status === 0)
    expect(report.config.gitSha).toMatch(new RegExp(`^${git.stdout.trim()}(-dirty)?$`));
  else expect(report.config.gitSha).toBeNull();
  expect(report.config.opponentSpecs).toEqual(
    ['Default', 'Example'].map(name => ({ name, weightsPath: null }))
  );
  for (const bot of report.bots) {
    expect(bot.perRun).toHaveLength(2);
    for (const run of bot.perRun) {
      expect(Object.keys(run)).toEqual(AXES);
      expect(Object.values(run).every(v => v === null || Number.isFinite(v))).toBe(true);
    }
  }
  expect(report.holm.familySize).toBe(5);
  const [gate] = report.holm.results;
  expect(gate).toMatchObject({
    persona: 'Survivor',
    p: survivor.signature.p,
    unadjustedPass: survivor.signature.pass,
    confirmatoryPass: survivor.signature.pass && gate.holmReject,
  });
  expect(gate.threshold).toBe(0.01);
  expect(stderr).toMatch(/Holm confirmatory family: m=5 \(--holm-family\)/);
  expect(stderr).toMatch(/Scavenge tripwire/);
  expect(stderr).toMatch(/Clock-hack tripwire/);
  for (const key of ['clockHack', 'scavenge']) {
    expect(control[key]).toBeNull();
    for (const row of survivor[key].rows)
      expect(row.delta).toBe(survivor.vsControl[row.axis]?.delta ?? null);
  }

  const path = join(dir, 'profile.json');
  writeFileSync(path, JSON.stringify(report));
  const matrix = runBehavior('separation', [path]).report;
  expect(matrix.pairs).toMatchObject([{ a: 'Survivor', b: 'Defensive', comparable: true }]);
  const [aggression] = matrix.pairs[0].axes;
  expect(aggression.delta).toBe(survivor.vsControl.aggression.delta);
});

it('pairs a fresh export with its sibling fixture and records the weights path', () => {
  const weights = join(dir, 'candidate.weights.js');
  const policy = new URL('../../src/ai/bcPolicyWeights.js', import.meta.url);
  writeFileSync(weights, `export { BC_POLICY } from '${policy.href}';`);
  copyFileSync('tests/fixtures/bc/forwardCases.json', join(dir, 'candidate.fixture.json'));
  const { report, stderr } = runBehavior('profile', [
    '--bots',
    `Candidate=${weights}`,
    '--opponents',
    'Default',
    '--reference',
    'Default',
    '--runs',
    '2',
    '--games',
    '1',
  ]);
  expect(report.bots[0]).toMatchObject({
    name: 'Candidate',
    weightsPath: weights,
    signature: null,
  });
  expect(report.holm).toBeNull();
  expect(stderr).toMatch(/loaded Candidate: .*parity/);
});

it('profiles every mirror seat and only the designated mixed seat in the turtle probe', () => {
  const { report } = runBehavior(
    'turtle',
    '--bots Example --field both --seats 3 --games 1 --maxTurns 5 --dominant 0'
  );
  const {
    mixed: [mixed],
    self: [mirror],
  } = report.fields;
  expect(mirror.raw).toMatchObject({ games: 1, activeTurns: 5, dominantTurns: 5, stalemates: 1 });
  expect(mixed.raw.games).toBe(3);
  expect(mixed.raw.activeTurns).toBeLessThan(mixed.raw.turnSum);
  for (const row of [mixed, mirror]) {
    expect(row.passRate).toBe(row.raw.passTurns / row.raw.activeTurns);
    expect(row.dominantPassRate).toBe(row.passRate);
    expect(row.endgameLeadPassRate).toBe(row.leadPassRate);
  }
});
