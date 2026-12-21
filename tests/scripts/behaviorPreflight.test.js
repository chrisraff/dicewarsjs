import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { behaviorDir, runBehavior } from '../helpers/behaviorCli.js';

const dir = behaviorDir();
const bot = ['--bot', 'Default'];
const sweep = ['--opponents', 'Example,Adaptive', '--runs', '2', '--games', '1'];
const weights = ['--weights', 'src/ai/bcPolicyWeights.js'];
const fixture = ['--fixture', 'tests/fixtures/bc/forwardCases.json'];

it.each([
  [[], /exactly one/],
  [[...bot, ...weights], /exactly one/],
  [[...bot, ...bot], /more than once/],
  [[...bot, ...fixture], /only applies/],
  [[...bot, 'report.json'], /Unexpected argument/],
  [[...bot, '--runs', '1'], /Invalid --runs/],
  [[...bot, '--games', '0'], /Invalid --games/],
  [[...bot, '--games', '2x'], /Invalid --games/],
  [[...bot, '--divisor', '0'], /--divisor must/],
  [[...bot, '--opponents', 'default'], /disjoint/],
  [['--bot', 'Missing'], /not a built-in/],
])('preflight rejects %j', (args, message) => {
  expect(runBehavior('preflight', args, 1).stderr).toMatch(message);
});

it('exercises real checkpoint parity and certifies same-seed determinism', () => {
  const { report, stderr } = runBehavior('preflight', [...weights, ...fixture, ...sweep]);
  expect(report.probePreflight).toMatchObject({ loaded: true, fixturelessGuard: 'fired' });
  expect(report.probePreflight.parity).toBeLessThan(1e-3);
  expect(report.nc1Sample).toMatchObject({
    zeroNoise: true,
    insufficient: false,
    liveRunsA: 2,
    liveRunsB: 2,
  });
  expect(report.nc1.pass).toBe(true);
  expect(report.halt).toBe(false);
  expect(report.nc2.note).toMatch(/ppo:curve/);
  expect(stderr).toMatch(/PRE-FLIGHT CLEAR/);
});

it('halts before A/A if a checkpoint has no parity fixture', () => {
  const { report, stderr } = runBehavior(
    'preflight',
    [...weights, '--fixture', join(dir, 'missing.json')],
    2
  );
  expect(report.halt).toBe(true);
  expect(report.probePreflight.loadError).toMatch(/parity fixture not found/);
  expect(report.nc1).toBeNull();
  expect(stderr).toMatch(/PRE-FLIGHT HALT/);
});

it('flags a custom noise floor and reports historic spread without halting', () => {
  const testRetest = { step: 100, spreadPp: 4.16 };
  writeFileSync(join(dir, 'strength.meta.json'), JSON.stringify({ testRetest }));
  const { report, stderr } = runBehavior('preflight', [
    ...bot,
    ...sweep,
    '--mde',
    'aggression:1000',
    '--divisor',
    '2',
    '--curve',
    join(dir, 'strength.jsonl'),
  ]);
  expect(report.config).toMatchObject({ mdeOverridden: ['aggression'], divisorOverridden: true });
  expect(report.nc2.testRetest).toEqual(testRetest);
  expect(stderr).toMatch(/NON-REGISTERED noise floor/);
  expect(stderr).toMatch(/spread 4\.16 pp at step 100/);
});
