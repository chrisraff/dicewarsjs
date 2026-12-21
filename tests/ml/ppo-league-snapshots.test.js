import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { dir, touch, writeManifest, snap, league } from './ppo-league-fixture.js';

afterEach(() => vi.restoreAllMocks());

it('uses baselines until the first manifest, then loads each id once in step order', async () => {
  const lg = league(join(dir, 'manifest.json'));
  for (const source of [league(), lg]) {
    expect(await source.refresh()).toEqual({ added: 0, poolSize: 0 });
    expect(source.draw(7).drawn.every(d => d.kind === 'baseline')).toBe(true);
  }

  const first = snap(100);
  writeManifest([first, { ...first, step: 200 }]);
  expect(await lg.refresh()).toEqual({ added: 1, poolSize: 1 });
  expect(lg.draw(7).drawn.some(d => d.kind === 'snapshot')).toBe(true);
  expect(await lg.refresh()).toEqual({ added: 0, poolSize: 1 });
  writeManifest([first, snap(300), snap(200)]);
  expect(await lg.refresh()).toEqual({ added: 2, poolSize: 3 });
  expect(lg.toJSON().pool.map(s => s.step)).toEqual([100, 200, 300]);
});

it('evicts the oldest policy without deleting or reimporting its weights', async () => {
  const files = [snap(100), snap(200), snap(300)];
  const path = writeManifest(files);
  const lg = league(path, { poolCap: 2 });
  expect(await lg.refresh()).toEqual({ added: 3, poolSize: 2 });
  expect(lg.toJSON().pool.map(s => s.step)).toEqual([200, 300]);
  expect(lg.stats().loadedSnapshots).toBe(3);
  for (const f of files) expect(existsSync(join(dir, f.weights))).toBe(true);
  rmSync(join(dir, files[0].weights));
  touch(path);
  expect(await lg.refresh()).toEqual({ added: 0, poolSize: 2 });
  expect(lg.stats().refreshSkips).toBe(0);
});

it('warns once when a producer removes weights before import, retaining the skip across restart', async () => {
  const first = snap(100);
  const path = writeManifest([first, snap(200), snap(300)]);
  rmSync(join(dir, first.weights));
  const a = league(path);
  const warn = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  expect(await a.refresh()).toEqual({ added: 2, poolSize: 2 });
  expect(a.stats()).toMatchObject({ refreshSkips: 1, loadedSnapshots: 3 });

  const b = league(path);
  await b.restore(a.toJSON());
  touch(path);
  expect(await b.refresh()).toEqual({ added: 0, poolSize: 2 });
  expect(b.stats().refreshSkips).toBe(1);
  expect(warn).toHaveBeenCalledOnce();
});

it('rejects an incompatible manifest before loading weights', async () => {
  const lg = league(writeManifest([snap(100)], { encodingVersion: 99 }));
  await expect(lg.refresh()).rejects.toThrow(/encodingVersion 99/);
  expect(lg.stats().loadedSnapshots).toBe(0);
});

// Only a missing top-level file is safe to skip. A present module can also
// throw ERR_MODULE_NOT_FOUND if one of its own imports is missing.
it.each([
  ['invalid syntax', 'export const = broken;', /./],
  ['missing dependency', "import './does-not-exist.js';", /does-not-exist/],
  ['missing policy', 'export const other = {};', /BC_POLICY/],
  [
    'unsupported version',
    'export const BC_POLICY = {encodingVersion:99,config:{maxAreas:32}};',
    /encodingVersion/,
  ],
])(
  'rejects %s on refresh and restore without publishing a partial pool',
  async (_, source, error) => {
    const broken = snap(200);
    const path = writeManifest([broken]);
    const weightsPath = join(dir, broken.weights);
    writeFileSync(weightsPath, source);
    const lg = league(path);
    await expect(lg.refresh()).rejects.toThrow(error);
    expect(lg.stats().refreshSkips).toBe(0);

    const saved = lg.toJSON();
    const good = snap(100);
    saved.pool.push({ ...good, weightsPath: join(dir, good.weights) }, { ...broken, weightsPath });
    saved.loadedIds.push(good.id, broken.id);
    await expect(lg.restore(saved)).rejects.toThrow(error);
    expect(lg.stats()).toMatchObject({ poolSize: 0, loadedSnapshots: 0 });
  }
);
