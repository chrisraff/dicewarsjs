import { join } from 'node:path';
import {
  numArg,
  openLeague,
  parseArgs,
  resolveLeaguePersistence,
} from '../../scripts/ppo-env-server.mjs';
import { dir, snap, writeManifest } from './ppo-league-fixture.js';

it('uses the trainer’s PFSP options for a real snapshot league and resumes its next seed', async () => {
  const manifest = writeManifest([snap(100)]);
  const opts = parseArgs([
    '--players=6',
    '--learner-seat=2',
    '--seed-base=31',
    '--reserve-baselines=4',
    '--pfsp-epsilon=0.1',
    '--pfsp-k=3',
    `--snapshot-manifest=${manifest}`,
    '--snapshot-pool-cap=12',
    '--league-dump-every=25',
    '--snapshot-store=disk',
  ]);
  const { league, checkpointer, dumpEvery } = await openLeague(opts);
  expect(league.toJSON().fingerprint).toMatchObject({
    count: 5,
    learnerSeat: 2,
    reserveBaselines: 4,
    pfspEpsilon: 0.1,
    pfspK: 3,
    poolCap: 12,
  });
  expect(dumpEvery).toBe(25);
  await league.refresh();
  league.recordResult(league.draw(31).drawn, { seatBeat: [1, 1, null, 0, 0, 0] });
  checkpointer.dump();
  const log = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  try {
    const resumed = await openLeague(opts);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('resumed league'));
    expect(resumed.league.stats()).toMatchObject({ episodeCount: 1, poolSize: 1, bookSize: 1 });
    expect(resumed.league.winRate('snap-100')).toBe(2 / 5);
    expect(resumed.leagueStatePath).toBe(join(dir, 'league-state-31.json'));
  } finally {
    log.mockRestore();
  }
});

it('shares the league defaults and rejects invalid checkpoint intervals before serving', async () => {
  const { league, dumpEvery } = await openLeague(parseArgs([]));
  expect(league.toJSON().fingerprint).toEqual({
    count: 6,
    learnerSeat: 0,
    baselineIds: ['ai_bc'],
    poolCap: 40,
    reserveBaselines: 3,
    pfspK: 2,
    pfspEpsilon: 0.05,
  });
  expect(dumpEvery).toBe(50);
  await expect(openLeague(parseArgs(['--league-dump-every=0']))).rejects.toThrow(
    /positive integer/
  );
});

it('requires --key=value and rejects typos and nonnumeric knobs', () => {
  expect(() => parseArgs(['--reward-shaping'])).toThrow(/expected --key=value/);
  expect(() => parseArgs(['--reward-shapng=1'])).toThrow(/Unknown flag --reward-shapng/);
  expect(() => numArg(parseArgs(['--pfsp-k=oops']), 'pfsp-k')).toThrow(/not a finite number/);
});

function resolve(args, seedBase = 1) {
  const opts = parseArgs(args);
  return resolveLeaguePersistence(opts, { seedBase, snapshotManifest: opts['snapshot-manifest'] });
}

it('persists a memory league only when given a state directory, keyed by seed base', () => {
  for (const flags of [[], [`--snapshot-manifest=${dir}/manifest.json`]]) {
    expect(resolve(flags)).toMatchObject({ store: { kind: 'memory' }, leagueStatePath: null });
  }
  for (const seed of [0, 7]) {
    expect(resolve([`--league-state-dir=${dir}`], seed)).toMatchObject({
      store: { kind: 'memory' },
      leagueStatePath: join(dir, `league-state-${seed}.json`),
    });
  }
});

it('derives the disk directory from the manifest and rejects invalid storage options', () => {
  const disk = '--snapshot-store=disk';
  expect(resolve([disk, `--snapshot-manifest=${dir}/manifest.json`], 3)).toMatchObject({
    store: { kind: 'disk' },
    leagueStateDir: dir,
    leagueStatePath: join(dir, 'league-state-3.json'),
  });
  expect(() => resolve([disk])).toThrow(/needs a shared directory/);
  expect(() => resolve(['--snapshot-store=redis'])).toThrow(/unknown/);
});
