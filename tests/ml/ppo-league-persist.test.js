import { join } from 'node:path';
import { makeSharedDiskStore } from '../../scripts/lib/ppo-league-store.mjs';
import { dir, writeManifest, snap, league } from './ppo-league-fixture.js';

const disk = (workerId = '1') => makeSharedDiskStore({ dir, workerId });
afterEach(() => vi.restoreAllMocks());

it.each(['memory', 'disk'])(
  'resumes a %s league with the same book, cursor and seeded draws',
  async kind => {
    const manifest = writeManifest([snap(100), snap(200), snap(300)]);
    const store = kind === 'disk' ? disk() : undefined;
    const a = league(manifest, { store });
    await a.refresh();
    a.recordResult(a.draw(7).drawn, { seatBeat: [null, 1, 0, 1, 0, 0, 1] });
    a.recordResult(a.draw(8).drawn, { truncated: true });
    a.recordResult(a.draw(9).drawn, { seatBeat: [null, 0, 1, 0.5, 1, 1, 0] });
    const saved = JSON.parse(JSON.stringify(a));
    store?.flush();
    expect(saved.episodeCount).toBe(3);
    expect(saved.storeKind).toBe(kind);
    if (store) expect(saved.book).toBeNull();

    const b = league(manifest, { store: store && disk() });
    expect(await b.restore(saved)).toEqual({
      restoredPool: 3,
      droppedPool: 0,
      bookSize: a.stats().bookSize,
    });
    expect(b.stats()).toEqual(a.stats());
    for (let seed = 0; seed < 60; seed++) {
      const field = b.draw(seed);
      expect(field.drawn).toEqual(a.draw(seed).drawn);
      expect(field.opponents.map(o => o.id)).toEqual(field.drawn.map(d => d.id));
      expect(field.opponents.every(o => typeof o.fn === 'function')).toBe(true);
      for (const { id } of field.drawn) expect(b.winRate(id)).toBe(a.winRate(id));
    }
    b.recordResult([{ id: 'fresh', seat: 1 }], { seatBeat: [null, 1] });
    expect(b.stats().episodeCount).toBe(4);
    expect(b.winRate('fresh')).toBe(1);
    expect(a.winRate('fresh')).toBe(0);
  }
);

it('keeps repeated opponents under one id and isolates in-memory records', async () => {
  const a = league();
  const { drawn } = a.draw(1);
  a.recordResult(drawn, { seatBeat: [null, 1, null, null, null, null, 0] });
  const b = league();
  await b.restore(a.toJSON());
  expect(b.winRate('ai_lookahead')).toBe(0.5);
  b.recordResult(drawn, { seatBeat: [null, 1] });
  expect(b.winRate('ai_lookahead')).toBe(2 / 3);
  expect(a.winRate('ai_lookahead')).toBe(0.5);
});

it('reads a peer shard into the live league', () => {
  const store = disk();
  const a = league(null, { store });
  a.recordResult([{ id: 'snapX', seat: 1 }], { seatBeat: [null, 1] });
  const peer = disk('2');
  peer.record('snapX', 0);
  peer.record('snapX', 0);
  peer.flush();
  store.refreshGlobal();
  expect(a.winRate('snapX')).toBe(1 / 3);
});

it('drops missing weights but retains the id and win rate without retrying', async () => {
  const manifest = writeManifest([snap(100), snap(200)]);
  const a = league(manifest);
  await a.refresh();
  a.recordResult([{ id: 'snap-100', seat: 1 }], { seatBeat: [null, 1] });
  const state = a.toJSON();
  // Use an uncached URL to simulate a fresh process after producer cleanup.
  state.pool[0].weightsPath = join(dir, 'gone.weights.js');
  const b = league(manifest);
  const warn = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  expect(await b.restore(state)).toEqual({ restoredPool: 1, droppedPool: 1, bookSize: 1 });
  expect(warn).toHaveBeenCalledOnce();
  expect(b.winRate('snap-100')).toBe(1);
  expect(b.stats().loadedSnapshots).toBe(2);
  expect(await b.refresh()).toEqual({ added: 0, poolSize: 1 });
});

it('preserves serialized pool order and polls even a same-mtime manifest after restart', async () => {
  const time = { mtime: 1_700_500_000 };
  const manifest = writeManifest([snap(100), snap(300)], time);
  const a = league(manifest);
  await a.refresh();
  const saved = a.toJSON();
  saved.pool.reverse();
  writeManifest([snap(100), snap(300), snap(400)], time);
  expect(await a.refresh()).toEqual({ added: 0, poolSize: 2 });
  const b = league(manifest);
  await b.restore(saved);
  expect(b.toJSON().pool.map(s => s.step)).toEqual([300, 100]);
  expect(b.draw(7).drawn).not.toEqual(a.draw(7).drawn);
  expect(await b.refresh()).toEqual({ added: 1, poolSize: 3 });
});

it('retains missing result warnings and the cumulative failure limit', async () => {
  const a = league();
  const warn = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  for (let i = 0; i < 9; i++) a.recordResult(a.draw(i).drawn, {});
  const b = league();
  await b.restore(a.toJSON());
  expect(b.stats().noSeatBeatGames).toBe(9);
  expect(() => b.recordResult(b.draw(9).drawn, {})).toThrow(/seatBeat/);
  expect(warn).toHaveBeenCalledOnce();
});

it('rejects unsupported schema and encoding versions before mutating the league', async () => {
  const lg = league();
  const state = lg.toJSON();
  for (const invalid of [null, { version: 1 }, { version: 999 }]) {
    await expect(lg.restore(invalid)).rejects.toThrow(/version/);
  }
  await expect(lg.restore({ ...state, encodingVersion: 99 })).rejects.toThrow(/encodingVersion/);
  expect(lg.toJSON()).toEqual(state);
});

it('rejects storage changes in either direction', async () => {
  const memory = league();
  const onDisk = league(null, { store: disk() });
  await expect(memory.restore(onDisk.toJSON())).rejects.toThrow(/storeKind/);
  await expect(onDisk.restore(memory.toJSON())).rejects.toThrow(/storeKind/);
});

it('rejects configuration drift, including reordered opponents', async () => {
  const saved = league().toJSON();
  for (const change of [
    { count: 5 },
    { learnerSeat: 1 },
    { poolCap: 20 },
    { reserveBaselines: 2 },
    { pfspK: 3 },
    { pfspEpsilon: 0.1 },
    { baselineCsv: 'ai_lookahead,ai_bc' },
    { baselineCsv: [...saved.fingerprint.baselineIds].reverse().join(',') },
  ]) {
    await expect(league(null, change).restore(saved)).rejects.toThrow(/fingerprint/);
  }
});
