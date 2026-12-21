#!/usr/bin/env node
import path from 'node:path';
import { cliArgs, loadBotSource, colors, cliError, pass, fail, warn } from './lib/cli-args.mjs';
import { compileCustomBot } from '../src/arena/customBotCompiler.js';
import { runMatch } from '../src/arena/matchRunner.js';

const args = cliArgs([], { switches: ['test'], maxPaths: 1 });
const file = args.paths[0];
if (!file) cliError('Usage: npm run validate-bot -- <file> [--test]');

console.log(`Validating: ${path.relative(process.cwd(), file)}\n`);
const name = path.parse(file).name;
let stage = 'File read';
try {
  const source = loadBotSource(file);
  stage = 'Compilation';
  const { fn, warnings } = compileCustomBot(source, name);
  pass('Syntax check');
  pass(stage);
  if (args.test) {
    stage = 'Test match';
    const { BUILT_IN_BOTS } = await import('../src/arena/builtInBots.js');
    const bots = [{ name, fn }, ...BUILT_IN_BOTS.filter(bot => bot.name !== name).slice(0, 3)];
    const { botStats } = runMatch({ bots, seed: 42, maxTurns: 5, recordHistory: false });
    const [{ errors, invalidMoves, placement }] = botStats;
    const place = placement + (['', 'st', 'nd', 'rd'][placement] ?? 'th');
    if (errors || invalidMoves) {
      warnings.push(
        `Test match: ${errors} error(s), ${invalidMoves} invalid move(s), placed ${place}`
      );
    } else {
      pass(`Test match (placed ${place}, 0 errors, 0 invalid moves)`);
    }
  }
  warnings.forEach(warn);
  const count = warnings.length;
  console.log(
    `\nResult: ${colors.green}PASS${colors.reset}${count ? ` (${count} warning${count === 1 ? '' : 's'})` : ''}`
  );
} catch (err) {
  fail(`${err instanceof SyntaxError ? 'Syntax check' : stage}: ${err.message}`);
  console.log(`\nResult: ${colors.red}FAIL${colors.reset} (1 error)`);
  process.exitCode = 1;
}
