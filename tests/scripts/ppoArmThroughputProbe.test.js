import { spawnSync } from 'node:child_process';

function run(args, expectedCode) {
  const { status, stdout, stderr, error } = spawnSync(
    process.execPath,
    ['scripts/ppo-arm-throughput-probe.mjs', ...args],
    { cwd: new URL('../../', import.meta.url), encoding: 'utf8', timeout: 30_000 }
  );
  if (error) throw error;
  if (status !== expectedCode)
    throw new Error(`Exit ${status}, expected ${expectedCode}\n${stderr}`);
  return { stdout, stderr };
}

it.each([
  ['--frobnicate=1', /Unknown flag/],
  ['--arms=abc', /finite number/],
  ['--opponents=', /opponents resolved to an empty field/],
  ['--learner-seat=99', /out of range/],
])('returns usage exit 1 for %s', (flag, expected) => {
  expect(run([flag], 1).stderr).toMatch(expected);
});

// Force the verdict with extreme targets. No machine-specific rate assertions.
const quick = [
  '--arms=2',
  '--envs-per-arm=1',
  '--seconds=0.05',
  '--warmup-seconds=0',
  '--cooldown-seconds=0',
  '--opponents=Default,Defensive,Example',
];

it('returns a pure JSON report for a feasible target and one result per arm', () => {
  const result = JSON.parse(run([...quick, '--target-fps=1', '--json'], 0).stdout);
  expect(result.config).toMatchObject({ arms: 2, envsPerArm: 1, totalWorkers: 2 });
  expect(result.config.oversubscription).toBeCloseTo(2 / result.config.cores);
  expect(result.baseline.stepsPerSec).toBeGreaterThan(0);
  expect(result.contendedArms).toHaveLength(2);
  expect(result.contention.contendedArmStepsPerSec).toEqual(
    result.contendedArms.map(arm => arm.stepsPerSec)
  );
  expect(result.verdict).toMatchObject({ verdict: 'GREEN', floor: 1 });
});

it('reports contention and exits 2 when the ceiling misses the target', () => {
  const { stdout } = run([...quick, '--target-fps=100000000'], 2);
  expect(stdout).toMatch(/baseline.*contended.*oversubscription.*RED.*BELOW the target/s);
});
