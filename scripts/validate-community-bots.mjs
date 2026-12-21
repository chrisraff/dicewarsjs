#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { runMatch } from '../src/arena/matchRunner.js';
import { BUILT_IN_BOTS } from '../src/arena/builtInBots.js';
import {
  findRegistryCollisions,
  loadCommunityBot,
  validationFailure,
} from './lib/tournament-field.mjs';
import { ROOT, cliError, pass, fail } from './lib/cli-args.mjs';

const dir = path.resolve(
  process.env.DICEWARS_COMMUNITY_BOTS_DIR || path.join(ROOT, 'community-bots')
);
let registry;
try {
  registry = JSON.parse(fs.readFileSync(path.join(dir, 'registry.json'), 'utf8'));
} catch (err) {
  cliError(`Cannot read community registry: ${err.message}`);
}
if (!Array.isArray(registry)) cliError('Registry must be a JSON array');
const active = registry.filter(entry => entry?.active !== false);
if (!active.length) {
  console.log('No active community bots found in registry.');
  process.exit(0);
}

const failures = findRegistryCollisions(active);
for (const entry of active) {
  try {
    if (!entry?.id) throw new Error('Missing required registry id');
    const fn = loadCommunityBot(entry, dir);
    const { name } = entry;
    const opponent = BUILT_IN_BOTS.find(bot => bot.name !== name);
    const { botStats, turnCount, winnerName } = runMatch({
      bots: [{ name, fn }, opponent],
      seed: 42,
      maxTurns: 200,
      recordHistory: false,
    });
    const issue = validationFailure(botStats[0]);
    if (issue) failures.push(`${name}: ${issue}`);
    else
      pass(
        `${name}: test match OK (${turnCount} turns, winner: ${winnerName ?? 'stalemate'}, ${botStats[0].errors} errors, ${botStats[0].invalidMoves} invalid moves)`
      );
  } catch (err) {
    failures.push(`${entry?.name || entry?.id || '<unnamed>'}: ${err.message}`);
  }
}
if (failures.length) {
  failures.forEach(fail);
  console.log(`\n${failures.length} failure(s)`);
  process.exitCode = 1;
} else {
  console.log('\nAll community bots validated successfully.');
}
