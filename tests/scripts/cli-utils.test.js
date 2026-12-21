import { loadBotSource, toTitleCase } from '../../scripts/lib/cli-args.mjs';
import { runScript } from '../helpers/script.js';

it.each([
  ['ppo-gate', ['--games', '3.5'], /Invalid --games/],
  ['ppo-gate', ['--seedbase', '0x50'], /Invalid --seedbase/],
  ['turtle-probe', ['--seats', '1'], /Invalid --seats/],
  ['turtle-probe', ['--field', 'mix'], /--field/],
  ['selfplay', ['--workers', '--no-write'], /requires a value/],
  ['arena', ['--games', '1', '--games', '2'], /more than once/],
])('%s rejects %j before running games', (command, args, message) => {
  expect(runScript(command, args, 1).stderr).toMatch(message);
});

it('reads bot source relative to the working directory and names missing files', () => {
  expect(loadBotSource('bots/random-bot.js')).toContain('state.myAreas');
  expect(() => loadBotSource('bots/missing.js')).toThrow(/File not found.*missing\.js/);
  expect(toTitleCase('super-smart-bot')).toBe('Super Smart Bot');
});
