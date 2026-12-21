// A distinct directory per test also isolates Node's dynamic import cache.
import { mkdtempSync, rmSync, writeFileSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeLeague } from '../../scripts/lib/ppo-league.mjs';

export const DEFAULT_OPPONENTS = 'ai_lookahead,ai_strategist,ai_expectimax,ai_bc,ai_defensive';
export const COUNT = 6;
export let dir;
let tick;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ppo-'));
  tick = 1_700_000_000;
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

// Force each new manifest to be visible even on coarse-grained filesystems.
export function touch(path, mtime = ++tick) {
  utimesSync(path, mtime, mtime);
}

// These tests exercise loading and sampling, never a policy forward pass.
export function snap(step) {
  const id = `snap-${step}`;
  const weights = `${id}.weights.js`;
  writeFileSync(
    join(dir, weights),
    'export const BC_POLICY = {encodingVersion:2,config:{maxAreas:32}};'
  );
  return { id, step, weights };
}

export function writeManifest(snapshots, { encodingVersion = 2, mtime } = {}) {
  const path = join(dir, 'manifest.json');
  const latestStep = Math.max(0, ...snapshots.map(s => s.step));
  writeFileSync(path, JSON.stringify({ encodingVersion, snapshots, latestStep }));
  touch(path, mtime);
  return path;
}

export function league(snapshotManifest, options) {
  return makeLeague({
    baselineCsv: DEFAULT_OPPONENTS,
    count: COUNT,
    learnerSeat: 0,
    snapshotManifest,
    ...options,
  });
}

export async function leagueWithPool(steps, options) {
  const lg = league(writeManifest(steps.map(snap)), options);
  await lg.refresh();
  return lg;
}
