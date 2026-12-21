import { join, resolve } from 'node:path';
import { readFileSync, writeFileSync } from 'node:fs';
import {
  buildTournamentField,
  findRegistryCollisions,
  validationFailure,
} from '../../scripts/lib/tournament-field.mjs';
import { PLAYER_VISIBLE_BOTS } from '../../src/arena/builtInBots.js';
import { scratchDir, runScript } from '../helpers/script.js';

const communityDir = resolve('community-bots');
const first = {
  id: 'alice/one',
  name: 'Blitz',
  author: 'alice',
  file: 'bigintersmind/connector.js',
};

it('keeps the public roster in order, includes active community authors and omits evaluation nets', () => {
  const registry = JSON.parse(readFileSync(join(communityDir, 'registry.json'), 'utf8'));
  const { bots, authorByName } = buildTournamentField({ registry, communityDir });
  const visible = PLAYER_VISIBLE_BOTS.map(b => b.name);
  const active = registry.filter(e => e.active !== false);
  expect(bots.map(b => b.name)).toEqual([
    ...visible,
    ...active.map(e => `${e.name} (${e.author})`),
  ]);
  expect(visible).toContain('Conqueror');
  for (const name of ['BC', 'PPO', 'Expectimax']) expect(authorByName.has(name)).toBe(false);
  for (const name of visible) expect(authorByName.get(name)).toBe('built-in');
  for (const e of active) expect(authorByName.get(`${e.name} (${e.author})`)).toBe(e.author);
  expect(authorByName.size).toBe(bots.length);
});

it('flags duplicate ids and names in review but keeps an unattended field playable', () => {
  const duplicate = { ...first, id: 'alice/two' };
  const other = { ...first, id: 'bob/one', author: 'bob' };
  expect(findRegistryCollisions([first, other])).toEqual([]);
  expect(findRegistryCollisions([first, duplicate, { ...other, id: first.id }])).toEqual([
    'Duplicate tournament name "Blitz (alice)"',
    'Duplicate registry id "alice/one"',
  ]);
  const warnings = [];
  const { bots } = buildTournamentField({
    communityDir,
    onWarn: msg => warnings.push(msg),
    registry: [
      first,
      duplicate,
      other,
      { ...other, active: false },
      null,
      { ...first, file: 'missing.js' },
      { ...first, file: '../bots/greedy-bot.js' },
    ],
  });
  expect(bots.slice(PLAYER_VISIBLE_BOTS.length).map(b => b.name)).toEqual([
    'Blitz (alice)',
    'Blitz (alice) #2',
    'Blitz (bob)',
  ]);
  expect(warnings).toHaveLength(3);
  expect(warnings[2]).toMatch(/traversal/);
});

it('allows passes and stray invalid moves alongside attacks but fails even one throw', () => {
  expect(validationFailure({ errors: 0, attacksMade: 0, invalidMoves: 0 })).toBeNull();
  expect(validationFailure({ errors: 0, attacksMade: 1, invalidMoves: 3 })).toBeNull();
  expect(validationFailure({ errors: 1, attacksMade: 5, invalidMoves: 0 })).toMatch(/threw/);
});

const dir = scratchDir();
it.each([
  ['return null;', 0, /0 errors, 0 invalid moves/],
  ['throw new Error("boom");', 1, /\[FAIL\].*Blitz.*ended in an error/],
  ['return {from:-1,to:-1};', 1, /\[FAIL\].*Blitz.*invalid move/],
])('propagates real match counters to the validator exit code for %s', (source, exit, pattern) => {
  writeFileSync(join(dir, 'bot.js'), source);
  writeFileSync(join(dir, 'registry.json'), JSON.stringify([{ ...first, file: 'bot.js' }]));
  const env = { ...process.env, DICEWARS_COMMUNITY_BOTS_DIR: dir };
  const { stdout } = runScript('validate-community-bots', [], exit, { env });
  expect(stdout).toMatch(pattern);
  if (exit === 0) expect(stdout).not.toContain('[WARN]');
});
