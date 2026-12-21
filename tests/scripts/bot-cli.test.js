import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runScript, scratchDir } from '../helpers/script.js';

const tmp = scratchDir();

it('creates a playable bot from either template and never overwrites an existing file', () => {
  // The generator writes relative to its own installation.
  mkdirSync(join(tmp, 'scripts/lib'), { recursive: true });
  mkdirSync(join(tmp, 'bots'));
  for (const file of [
    'scripts/new-bot.mjs',
    'scripts/lib/cli-args.mjs',
    'bots/random-bot.js',
    'bots/strategic-bot.js',
  ]) {
    copyFileSync(file, join(tmp, file));
  }
  const create = (args, status) => runScript('new-bot', args, status, { cwd: tmp });
  create(['my-first']);
  create(['--template', 'strategic', 'my-next']);
  const first = join(tmp, 'bots/my-first-bot.js');
  const source = readFileSync(first, 'utf8');
  expect(source).toContain('My First Bot — based on random template');
  expect(readFileSync(join(tmp, 'bots/my-next-bot.js'), 'utf8')).toContain(
    'My Next Bot — based on strategic template'
  );
  expect(create(['my-first', '--template', 'strategic'], 1).stderr).toContain('already exists');
  expect(readFileSync(first, 'utf8')).toBe(source);
  expect(runScript('validate-bot', ['--test', first]).stdout).toContain('[PASS] Test match');
});

it.each([
  ['function {{{', 1, /\[FAIL\] Syntax check/],
  ['throw new Error("boom")', 1, /\[FAIL\] Compilation.*boom/],
  ['return null;', 0, /\[WARN\].*returned null/],
])('reports validation errors and warnings for %s', (source, exit, expected) => {
  const file = join(tmp, 'probe.js');
  writeFileSync(file, source);
  expect(runScript('validate-bot', [file], exit).stdout).toMatch(expected);
});

it('distinguishes a custom bot from its built-in namesake and reports illegal moves', () => {
  const file = join(tmp, 'Adaptive.js');
  writeFileSync(file, 'return {from:-1,to:-1};');
  const custom = runScript('benchmark-bot', [file, '--games', '1']).stdout;
  expect(custom).toMatch(/Adaptive \(custom\)/);
  expect(custom).toMatch(/Forced ends:.*[1-9]\d* invalid move/);
  const builtin = runScript('benchmark-bot', ['--games', '1', 'Adaptive']).stdout;
  expect(builtin).toContain('Adaptive (built-in)');
  expect(builtin).toMatch(/Avg ms\/move:\s+[\d.]+ ms/);
  expect(builtin).toMatch(/ELO:\s+\d+/);
}, 15000);

it.each([
  ['new-bot', ['../name'], /Invalid bot name/],
  ['new-bot', ['sample', '--template', 'unknown'], /Unknown template/],
  ['validate-bot', [], /Usage/],
  ['benchmark-bot', ['missing.js'], /File not found/],
  ['benchmark-bot', ['Adaptive', '--games', '0'], /Invalid --games/],
])('rejects invalid input to %s %j', (cmd, args, reason) => {
  expect(runScript(cmd, args, 1).stderr).toMatch(reason);
});
