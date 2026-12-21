import {
  makeCheckpointDumper,
  formatDoneLine,
  resumeStartEpisode,
  shouldRunEpisode,
} from '../../scripts/ppo-env-server.mjs';

const state = { version: 2, episodeCount: 7 };
const path = '/run/league-state.json';
function checkpoint(leagueStatePath = path) {
  const toJSON = vi.fn(() => state);
  const flush = vi.fn();
  const writeJson = vi.fn();
  const dumper = makeCheckpointDumper({
    leagueStatePath,
    league: { toJSON },
    store: { flush },
    writeJson,
    maxConsecutiveFailures: 2,
  });
  return { ...dumper, toJSON, writeJson, flush };
}

it('does no checkpoint work without a path', () => {
  const { dump, toJSON, writeJson, flush, getDumpFailures } = checkpoint(null);
  dump();
  for (const operation of [toJSON, writeJson, flush]) expect(operation).not.toHaveBeenCalled();
  expect(getDumpFailures()).toBe(0);
});

it('writes the cursor before the shard and aborts only on consecutive failures', () => {
  const { dump, writeJson, flush, getDumpFailures } = checkpoint();
  const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  try {
    flush.mockImplementationOnce(() => {
      throw new Error('bad shard');
    });
    dump();
    expect(writeJson).toHaveBeenCalledWith(path, state);
    expect(writeJson).toHaveBeenCalledBefore(flush);
    expect(getDumpFailures()).toBe(1);
    dump(); // success resets the consecutive count, preserving the total
    writeJson.mockImplementation(() => {
      throw new Error('ENOSPC');
    });
    dump();
    expect(dump).toThrow(/2 consecutive league-state dumps failed.*ENOSPC/);
    expect(getDumpFailures()).toBe(3);
    expect(stderr).toHaveBeenCalledTimes(3);
    expect(flush).toHaveBeenCalledTimes(2);
  } finally {
    stderr.mockRestore();
  }
});

it('preserves the health fields consumed by the probes', () => {
  const stats = {
    decisiveGames: 120,
    truncatedGames: 5,
    decisiveRate: 0.96,
    poolSize: 8,
    loadedSnapshots: 30,
    bookSize: 11,
    episodeCount: 125,
    refreshSkips: 2,
    noSeatBeatGames: 0,
  };
  expect(formatDoneLine(123, stats, 3)).toBe(
    'PPO_ENV_SERVER DONE episodes=123 decisiveGames=120 truncatedGames=5 decisiveRate=0.9600 ' +
      'poolSize=8 loadedSnapshots=30 bookSize=11 episodeCount=125 refreshSkips=2 ' +
      'noSeatBeatGames=0 dumpFailures=3'
  );
});

it('counts booked episodes toward the total after restart, with zero meaning unbounded', () => {
  const first = resumeStartEpisode({ stats: () => state });
  expect(first).toBe(7);
  expect(shouldRunEpisode(first, 8)).toBe(true);
  expect(shouldRunEpisode(first, 7)).toBe(false);
  expect(shouldRunEpisode(first, 6)).toBe(false);
  expect(shouldRunEpisode(first, 0)).toBe(true);
});
