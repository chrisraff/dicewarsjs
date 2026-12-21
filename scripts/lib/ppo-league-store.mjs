// Decision-time operations stay in memory. Only checkpointing, flush and
// refreshGlobal touch disk, between episodes.
import {
  closeSync,
  fsyncSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

export function writeJsonAtomic(path, obj) {
  const tmp = `${path}.tmp`;
  const fd = openSync(tmp, 'w');
  try {
    writeFileSync(fd, JSON.stringify(obj));
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(tmp, path);
}

function add(book, id, wins, games = 1) {
  const record = book.get(id);
  if (record) {
    record.wins += wins;
    record.games += games;
  } else {
    book.set(id, { wins, games });
  }
}

function rate(own, peers) {
  const games = (own?.games ?? 0) + (peers?.games ?? 0);
  return games > 0 ? ((own?.wins ?? 0) + (peers?.wins ?? 0)) / games : 0;
}

// Copy records both ways so future updates cannot change a saved checkpoint.
function entries(book) {
  return Array.from(book, ([id, { wins, games }]) => [id, { wins, games }]);
}

function restore(book, records) {
  book.clear();
  for (const [id, { wins, games }] of records) book.set(id, { wins, games });
}

/** @returns {import('./ppo-league.mjs').LeagueStore} */
export function makeInMemoryStore() {
  const book = new Map();
  return {
    kind: 'memory',
    record: (id, beat) => add(book, id, beat),
    winRate: id => rate(book.get(id)),
    size: () => book.size,
    toJSON: () => entries(book),
    restore: records => restore(book, records ?? []),
    flush() {},
    refreshGlobal() {},
  };
}

/**
 * Each worker writes only its own shard. Recompute the peer totals from
 * scratch each poll so repeated reads never double-count an opponent.
 * @returns {import('./ppo-league.mjs').LeagueStore}
 */
export function makeSharedDiskStore({ dir, workerId }) {
  if (!dir) throw new Error('makeSharedDiskStore: a shared `dir` is required.');
  if (workerId === undefined || workerId === null || workerId === '') {
    throw new Error('makeSharedDiskStore: a stable `workerId` is required (the env seed_base).');
  }
  const own = new Map();
  let peers = new Map();
  const file = `book-shard-${workerId}.json`;
  const path = join(dir, file);
  const warned = new Set();

  // A missing own shard is a cold start. Corruption must stop the resume.
  function loadOwnShard() {
    try {
      restore(own, JSON.parse(readFileSync(path, 'utf8')));
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
      own.clear();
    }
  }
  loadOwnShard();

  return {
    kind: 'disk',
    record: (id, beat) => add(own, id, beat),
    winRate: id => rate(own.get(id), peers.get(id)),
    size() {
      let n = own.size;
      for (const id of peers.keys()) if (!own.has(id)) n++;
      return n;
    },
    toJSON: () => null, // The shard is authoritative on restart.
    restore: loadOwnShard,
    flush: () => writeJsonAtomic(path, entries(own)),
    refreshGlobal() {
      let names;
      try {
        names = readdirSync(dir);
      } catch (err) {
        if (err.code === 'ENOENT') return;
        throw err;
      }
      const next = new Map();
      for (const name of names) {
        if (name === file || !/^book-shard-.+\.json$/.test(name)) continue;
        let records;
        try {
          records = JSON.parse(readFileSync(join(dir, name), 'utf8'));
        } catch (err) {
          // A replaced or incomplete peer file can recover at the next poll.
          if (err.code !== 'ENOENT' && !(err instanceof SyntaxError) && !warned.has(name)) {
            warned.add(name);
            process.stderr.write(
              `[ppo-league-store] cannot read peer shard ${name} (${err.code ?? err.message}); skipping.\n`
            );
          }
          continue;
        }
        if (!Array.isArray(records)) continue;
        for (const entry of records) {
          if (!Array.isArray(entry)) continue;
          const [id, rec] = entry;
          if (typeof rec?.wins === 'number' && typeof rec.games === 'number') {
            add(next, id, rec.wins, rec.games);
          }
        }
      }
      peers = next;
    },
  };
}
