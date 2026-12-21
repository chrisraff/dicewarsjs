import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { behaviorDir, runBehavior } from '../helpers/behaviorCli.js';

const dir = behaviorDir();
const gate = '--require-separated';
const run = (args, status) => runBehavior('separation', args, status);

function file(name, aggression, gitSha = 'abc1234') {
  const path = join(dir, `${name}.json`);
  const config = {
    runs: 3,
    games: 1,
    stride: 1000,
    rotations: 2,
    fieldSize: 2,
    gitSha,
    quarantine: { on: true },
    opponents: ['Default'],
    opponentSpecs: [{ name: 'Default', weightsPath: null }],
  };
  const row = { aggression, kills: aggression == null ? null : 2, avgDiceReserve: aggression };
  const bots = [{ name, perRun: [row, row, row], liveRuns: aggression == null ? 0 : 3 }];
  writeFileSync(path, JSON.stringify({ config, bots }));
  return path;
}

const base = file('Conqueror', 1);
const blitz = file('Blitz', 2);
const same = file('Survivor', 1);
const pilot = file('Pilot', 1.2);
const missing = file('Predator', null);

it.each([
  [[], /Need at least one/],
  [[base, '--missing'], /Unknown flag/],
  [[base, '--mde=kills:0.5'], /Unknown flag/],
  [[base, '--mde'], /requires a value/],
  [[base, '--mde', 'kills:0'], /Invalid --mde/],
  [[base, '--mde', 'kills:1', '--mde', 'kills:2'], /more than once/],
  [[base, base], /appears in both/],
  [[base, blitz, '--bots', 'Missing'], /not found/],
  [[base, blitz, '--bots', 'Blitz,Blitz'], /duplicate/],
  [[base, blitz, '--bots', 'Blitz'], /Need >= 2/],
  [[base, pilot, gate], /nothing to gate/],
  [[base, blitz, '--shipped', 'Blitz,Survivor', gate], /not among the selected/],
  [[base, blitz, '--shipped', 'Blitz,Conqueror'], /only scopes/],
])('rejects unsafe pairing arguments %#', (args, message) => {
  expect(run(args, 1).stderr).toMatch(message);
});

it('requires an explicit override and a warning for cross-revision pairing', () => {
  const other = file('Control', 1, 'def5678');
  expect(run([base, other], 1).stderr).toMatch(/git-SHA drift/);
  expect(run([base, other, '--allow-sha-drift']).stderr).toMatch(
    /WARNING: pairing across git SHAs/
  );
});

it('orders named bots and reports provenance, registered differences and descriptive deltas', () => {
  const { report, stderr } = run([gate, base, pilot, blitz, '--bots', 'Blitz,Conqueror']);
  expect(report.config.bots).toMatchObject([
    { name: 'Blitz', from: blitz },
    { name: 'Conqueror', from: base },
  ]);
  expect(report.config.mde.kills).toEqual({ rule: 'relative', fraction: 0.15 });
  expect(report.requireSeparated).toMatchObject({ pass: true, roster: ['Blitz', 'Conqueror'] });
  expect(report.pairs).toHaveLength(1);
  const [pair] = report.pairs;
  expect(pair.onAxes).toEqual(['aggression']);
  expect(pair.descriptive).toContainEqual(
    expect.objectContaining({ axis: 'avgDiceReserve', delta: 1 })
  );
  expect(stderr).toMatch(/Blitz × Conqueror: SEPARATED on aggression/);
});

it('fails the ship gate on equal and incomparable pairs, including the base', () => {
  const { report, stderr } = run([gate, base, blitz, same, missing], 2);
  expect(report.requireSeparated.pass).toBe(false);
  expect(report.requireSeparated.failing).toContain('Conqueror × Survivor');
  expect(report.requireSeparated.failing).toContain('Blitz × Predator');
  expect(stderr).toMatch(/0 live runs/);
  expect(stderr).toMatch(/NO COMPARABLE DATA/);
  expect(stderr).toMatch(/--require-separated: FAIL/);
});

it('labels a custom roster and treats an explicit kills bar as absolute even at the profile default', () => {
  const args = [gate, '--shipped', 'Conqueror,Pilot', base, pilot];
  expect(run(args, 2).report.requireSeparated.pass).toBe(false);
  const { report, stderr } = run([...args, '--mde', 'aggression:0.1,kills:0.5']);
  expect(report.config.mde.kills).toEqual({ rule: 'absolute', value: 0.5 });
  expect(report.requireSeparated).toMatchObject({
    pass: true,
    mdeOverridden: ['aggression', 'kills'],
  });
  expect(stderr).toMatch(/PASS .*OVERRIDDEN/);
});
