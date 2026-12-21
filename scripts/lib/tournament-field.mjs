import fs from 'node:fs';
import path from 'node:path';
import { PLAYER_VISIBLE_BOTS } from '../../src/arena/builtInBots.js';
import { compileSandboxedBot } from './bot-sandbox.mjs';

export const communityDisplayName = entry => `${entry.name} (${entry.author})`;

// Reject duplicates in review. An unattended tournament instead disambiguates
// the names and keeps the rest of the field playable.
export function findRegistryCollisions(entries) {
  const ids = new Set();
  const names = new Set();
  const errors = [];
  for (const entry of entries) {
    if (entry?.id) {
      if (ids.has(entry.id)) errors.push(`Duplicate registry id "${entry.id}"`);
      ids.add(entry.id);
    }
    if (entry?.name && entry.author) {
      const name = communityDisplayName(entry);
      if (names.has(name)) errors.push(`Duplicate tournament name "${name}"`);
      names.add(name);
    }
  }
  return errors;
}

export function loadCommunityBot(entry, dir) {
  if (
    ![entry?.name, entry?.author, entry?.file].every(
      value => typeof value === 'string' && value.trim()
    )
  ) {
    throw new Error('Missing required fields in registry (need: name, file, author)');
  }
  const file = path.resolve(dir, entry.file);
  if (!file.startsWith(path.resolve(dir) + path.sep))
    throw new Error(`Path traversal detected: ${entry.file}`);
  if (!fs.existsSync(file)) throw new Error(`Bot file not found: ${entry.file}`);
  return compileSandboxedBot(fs.readFileSync(file, 'utf8'), entry.name);
}

// runMatch converts bot throws and illegal moves into counters. A harmless
// pass or an occasional invalid move alongside legal attacks is allowed.
export function validationFailure({ errors, invalidMoves, attacksMade }) {
  if (errors) return `bot threw during the test match — ${errors} turn(s) ended in an error`;
  if (invalidMoves && !attacksMade) return `${invalidMoves} invalid move(s) and no valid attacks`;
  return null;
}

export function buildTournamentField({ registry = [], communityDir, onWarn, onLoad } = {}) {
  const bots = PLAYER_VISIBLE_BOTS.map(({ name, fn }) => ({ name, fn }));
  const authorByName = new Map(bots.map(b => [b.name, 'built-in']));
  for (const entry of Array.isArray(registry) ? registry : []) {
    if (entry?.active === false) continue;
    let fn;
    try {
      fn = loadCommunityBot(entry, communityDir);
    } catch (err) {
      onWarn?.(`Skipping ${entry?.name ?? '<unnamed>'}: ${err.message}`);
      continue;
    }
    const base = communityDisplayName(entry);
    let name = base;
    for (let n = 2; authorByName.has(name); n++) name = `${base} #${n}`;
    bots.push({ name, fn });
    authorByName.set(name, entry.author);
    onLoad?.(name);
  }
  return { bots, authorByName };
}
