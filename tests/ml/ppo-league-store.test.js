import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  makeInMemoryStore,
  makeSharedDiskStore,
  writeJsonAtomic,
} from '../../scripts/lib/ppo-league-store.mjs';
import { dir } from './ppo-league-fixture.js';

it('copies the memory book in both directions and clears on null restore', () => {
  const a = makeInMemoryStore();
  expect(a.winRate('x')).toBe(0);
  for (const beat of [1, 0, 0.5]) a.record('x', beat);
  a.flush();
  a.refreshGlobal();
  const saved = a.toJSON();
  const b = makeInMemoryStore();
  b.restore(saved);
  a.record('x', 0);
  b.record('x', 1);
  expect(saved).toEqual([['x', { wins: 1.5, games: 3 }]]);
  expect(a.winRate('x')).toBe(1.5 / 4);
  expect(b.winRate('x')).toBe(2.5 / 4);
  b.restore(null);
  expect(b.size()).toBe(0);
});

it('atomically replaces a checkpoint even with a stale temporary file', () => {
  const path = join(dir, 'state.json');
  writeJsonAtomic(path, { a: 1 });
  writeFileSync(`${path}.tmp`, 'garbage{{{');
  expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ a: 1 });
  writeJsonAtomic(path, { a: 2, b: [3] });
  expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ a: 2, b: [3] });
  expect(existsSync(`${path}.tmp`)).toBe(false);
});

const disk = workerId => makeSharedDiskStore({ dir, workerId });
const shard = id => join(dir, `book-shard-${id}.json`);

it('requires a directory and a stable worker id', () => {
  expect(() => makeSharedDiskStore({ dir: '', workerId: '1' })).toThrow(/dir/);
  for (const id of [undefined, null, '']) expect(() => disk(id)).toThrow(/workerId/);
});

it('both workers count their own and peer games once, even on repeated polls', () => {
  const a = disk('1');
  const b = disk('2');
  a.refreshGlobal();
  expect(a.size()).toBe(0);
  expect(a.winRate('x')).toBe(0);
  a.record('x', 1);
  a.record('x', 0);
  a.record('own', 1);
  b.record('x', 1);
  b.record('peer', 0);
  b.flush();
  a.flush();

  for (const worker of [a, b, a, b]) {
    worker.refreshGlobal();
    expect(worker.winRate('x')).toBe(2 / 3);
    expect(worker.size()).toBe(3);
  }
  b.record('x', 0);
  b.flush();
  a.refreshGlobal();
  expect(a.winRate('x')).toBe(2 / 4);
});

it('recovers own records from the shard, failing on corruption', () => {
  const a = disk(0);
  a.record('x', 1);
  a.flush();
  expect(a.toJSON()).toBeNull();
  const resumed = disk(0);
  expect(resumed.winRate('x')).toBe(1);
  resumed.record('x', 0);
  resumed.restore(null);
  expect(resumed.winRate('x')).toBe(1);
  writeFileSync(shard(0), '{');
  expect(() => disk(0)).toThrow(SyntaxError);
});

it('ignores torn, malformed or in-flight peer records and forgets deleted ones', () => {
  const a = disk('1');
  writeJsonAtomic(shard(2), [null, ['x', null], ['x', { wins: 1, games: 2 }]]);
  writeFileSync(shard(3), '{');
  writeJsonAtomic(`${shard(4)}.tmp`, [['x', { wins: 9, games: 9 }]]);
  writeJsonAtomic(shard(5), {});
  a.refreshGlobal();
  expect(a.winRate('x')).toBe(0.5);
  rmSync(shard(2));
  a.refreshGlobal();
  expect(a.size()).toBe(0);
});

it('warns only once for a persistently unreadable peer shard', () => {
  mkdirSync(shard(2));
  const a = disk('1');
  const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  try {
    a.refreshGlobal();
    a.refreshGlobal();
    expect(stderr).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('book-shard-2.json'));
  } finally {
    stderr.mockRestore();
  }
});
