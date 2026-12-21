import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { makeBC } from '../../src/ai/ai_bc.js';
import { BUILT_IN_BOTS } from '../../src/arena/builtInBots.js';
import {
  ENCODING_VERSION,
  SUPPORTED_ENCODING_VERSIONS,
} from '../../src/arena/encodeObservation.js';
import { mulberry32 } from '../../src/engine/rng.js';
import { makeInMemoryStore } from './ppo-league-store.mjs';

const BY_ID = new Map(BUILT_IN_BOTS.map(bot => [bot.id, bot]));
// An uncredited book quietly turns PFSP into uniform sampling. Warn once,
// then fail if the run keeps returning decisive games without seatBeat.
const MAX_NO_SEATBEAT_GAMES = 10;
const STATE_SCHEMA_VERSION = 2;

/**
 * @typedef {object} LeagueStore the pluggable win-rate backend (see ppo-league-store.mjs).
 * @property {(id: string, beat: number) => void} record fold a pairwise result (`beat ∈ {0,0.5,1}`).
 * @property {(id: string) => number} winRate the learner's win-rate vs `id` (0 for unseen).
 * @property {() => number} size distinct booked opponent ids (the `stats().bookSize` health metric).
 * @property {() => (Array|null)} toJSON serialize the book (entries array; `null` if it lives off-band).
 * @property {(entries: Array|null) => void} restore reload the book from a `toJSON()` payload.
 * @property {() => void} flush persist this worker's book (no-op for the in-memory store).
 * @property {() => void} refreshGlobal re-fold peer books (no-op for the in-memory store).
 */

function parseIds(idCsv) {
  const ids = idCsv
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
  if (ids.length === 0) throw new Error('--opponents resolved to an empty list.');
  return ids;
}

function baseline(id) {
  const bot = BY_ID.get(id);
  if (!bot)
    throw new Error(`Unknown opponent bot id "${id}". Known: ${[...BY_ID.keys()].join(', ')}.`);
  return bot;
}

function cycleField(ids, count) {
  return Array.from({ length: count }, (_, i) => {
    const { id, name, fn } = baseline(ids[i % ids.length]);
    return { id, name: `${name}@${i}`, fn };
  });
}

// The producer may collect a weights file between the manifest read and
// import. A broken module or missing dependency in a present file is fatal.
async function loadSnapshot({ id, step }, weightsPath, operation) {
  let mod;
  try {
    mod = await import(pathToFileURL(weightsPath).href);
  } catch (err) {
    if (
      (err.code === 'ENOENT' || err.code === 'ERR_MODULE_NOT_FOUND') &&
      !existsSync(weightsPath)
    ) {
      return null;
    }
    throw err;
  }
  if (!mod.BC_POLICY) {
    throw new Error(
      `ppo-league.${operation}: snapshot ${id} (${weightsPath}) exports no BC_POLICY — ` +
        'corrupt/truncated weights module.'
    );
  }
  return {
    id,
    name: id,
    step,
    weightsPath,
    kind: 'snapshot',
    fn: makeBC({ policy: mod.BC_POLICY }),
  };
}

/**
 * Reserve distinct built-ins, sample snapshots with replacement by the
 * learner's loss rate, then shuffle into non-learner seats. Draws use a
 * private seeded stream. Poll the manifest and flush the store between games.
 * @param {object} options
 * @param {string} options.baselineCsv
 * @param {number} options.count - Opponent seats
 * @param {number} options.learnerSeat
 * @param {string} [options.snapshotManifest]
 * @param {number} [options.poolCap]
 * @param {number} [options.reserveBaselines]
 * @param {number} [options.pfspEpsilon]
 * @param {number} [options.pfspK]
 * @param {LeagueStore} [options.store]
 */
export function makeLeague({
  baselineCsv,
  count,
  learnerSeat,
  snapshotManifest = null,
  poolCap = 40,
  reserveBaselines = 3,
  pfspEpsilon = 0.05,
  pfspK = 2,
  store = makeInMemoryStore(),
}) {
  if (!Number.isInteger(count) || count <= 0) {
    throw new Error(`makeLeague: count must be a positive integer, got ${count}.`);
  }
  if (!Number.isInteger(learnerSeat) || learnerSeat < 0 || learnerSeat > count) {
    throw new Error(
      `makeLeague: learnerSeat ${learnerSeat} out of range [0, ${count}] for count ${count}.`
    );
  }
  if (!Number.isInteger(poolCap) || poolCap <= 0) {
    throw new Error(`makeLeague: poolCap must be a positive integer, got ${poolCap}.`);
  }

  if (!Number.isFinite(pfspEpsilon) || pfspEpsilon <= 0 || pfspEpsilon > 1) {
    throw new Error(`makeLeague: pfspEpsilon must be in (0, 1], got ${pfspEpsilon}.`);
  }
  if (!Number.isFinite(pfspK) || pfspK < 0) {
    throw new Error(`makeLeague: pfspK must be a finite number >= 0, got ${pfspK}.`);
  }
  if (!Number.isInteger(reserveBaselines) || reserveBaselines < 0) {
    throw new Error(
      `makeLeague: reserveBaselines must be a non-negative integer, got ${reserveBaselines}.`
    );
  }
  const baselineIds = parseIds(baselineCsv);
  const baselineField = cycleField(baselineIds, count);
  // Include the entire CSV even when the fixed field has fewer seats.
  const reserveBaselinePool = [...new Set(baselineIds)]
    .filter(id => id !== 'ai_bc')
    .map(id => {
      const { name, fn } = baseline(id);
      return { id, name, fn, kind: 'baseline' };
    });
  const reserveCount = Math.min(reserveBaselines, count, reserveBaselinePool.length);
  if (snapshotManifest && reserveCount === count) {
    throw new Error(
      `makeLeague: reserveBaselines=${reserveBaselines} with ${reserveBaselinePool.length} distinct ` +
        `reserve baseline(s) fills all ${count} opponent seat(s), so draw() can never seat a PFSP ` +
        `snapshot despite a configured snapshot manifest. Lower reserveBaselines or raise the player count.`
    );
  }

  baselineField.forEach(entry => Object.freeze(entry));
  Object.freeze(baselineField);

  const fingerprint = Object.freeze({
    count,
    learnerSeat,
    poolCap,
    reserveBaselines,
    pfspEpsilon,
    pfspK,
    baselineIds: Object.freeze(baselineIds),
  });

  let decisiveGames = 0;
  let truncatedGames = 0;
  let episodeCount = 0;
  let warnedNoSeatBeat = false;
  let noSeatBeatGames = 0;
  const pool = [];
  const loadedIds = new Set();
  let manifestMtimeMs = -1;
  let refreshSkips = 0;
  const seatOf = k => (k < learnerSeat ? k : k + 1);
  const sampleByWeight = (rng, items, weights, total) => {
    let r = rng() * total;
    for (let i = 0; i < items.length; i++) {
      r -= weights[i];
      if (r < 0) return items[i];
    }
    return items[items.length - 1];
  };

  return {
    draw(seed) {
      if (pool.length === 0) {
        return {
          opponents: baselineField,
          drawn: baselineField.map((bot, i) => ({ id: bot.id, kind: 'baseline', seat: seatOf(i) })),
        };
      }

      const rng = mulberry32(seed >>> 0);
      const field = [];

      // Partial Fisher-Yates fixes the draw order as well as the distribution.
      const reservePick = reserveBaselinePool.slice();
      for (let i = 0; i < reserveCount; i++) {
        const j = i + Math.floor(rng() * (reservePick.length - i));
        const picked = reservePick[j];
        reservePick[j] = reservePick[i];
        reservePick[i] = picked;
        field.push(picked);
      }

      const pfspCount = count - reserveCount;
      if (pfspCount > 0) {
        const weights = pool.map(s =>
          Math.pow(Math.max(pfspEpsilon, 1 - store.winRate(s.id)), pfspK)
        );
        let total = 0;
        for (const w of weights) total += w;
        // Very large exponents can underflow even the positive weight floor.
        if (total === 0) {
          weights.fill(1);
          total = pool.length;
        }
        for (let i = 0; i < pfspCount; i++) {
          field.push(sampleByWeight(rng, pool, weights, total));
        }
      }

      for (let i = field.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        const tmp = field[i];
        field[i] = field[j];
        field[j] = tmp;
      }

      const opponents = field.map((e, i) => ({ id: e.id, name: `${e.name}@${i}`, fn: e.fn }));
      const drawn = field.map((e, i) => ({ id: e.id, kind: e.kind, seat: seatOf(i) }));
      return { opponents, drawn };
    },

    // Every booked episode advances the resume seed, including truncations
    // and losses before the first learner decision. Only decisive games count
    // toward the pairwise record, once per opponent seat.
    recordResult(drawn, result) {
      episodeCount++;
      if (result.truncated) {
        truncatedGames++;
        return;
      }
      decisiveGames++;
      const { seatBeat } = result;
      if (!Array.isArray(seatBeat)) {
        noSeatBeatGames++;
        if (!warnedNoSeatBeat) {
          warnedNoSeatBeat = true;
          process.stderr.write(
            '[ppo-league] decisive game had no seatBeat[] — win-rate book not credited; check the ' +
              'runSelfPlayEpisode/runMatch placement contract.\n'
          );
        }
        if (noSeatBeatGames >= MAX_NO_SEATBEAT_GAMES) {
          throw new Error(
            `ppo-league.recordResult: ${noSeatBeatGames} decisive games had no seatBeat[] — the ` +
              `win-rate book is not being credited and B4's PFSP sampler has collapsed to uniform. ` +
              `Fix the runSelfPlayEpisode/runMatch placement contract.`
          );
        }
        return;
      }
      for (const d of drawn) {
        const beat = seatBeat[d.seat];
        if (beat === null || beat === undefined) continue;
        if (beat !== 0 && beat !== 1 && beat !== 0.5) {
          throw new Error(
            `ppo-league.recordResult: seatBeat[${d.seat}]=${beat} outside {0,0.5,1} — shaper/seat ` +
              `desync (a corrupt win-rate book would poison B4's PFSP sampler).`
          );
        }
        store.record(d.id, beat);
      }
    },

    winRate: id => store.winRate(id),

    async refresh() {
      if (!snapshotManifest) return { added: 0, poolSize: pool.length };
      let stat;
      try {
        stat = statSync(snapshotManifest);
      } catch (err) {
        if (err.code === 'ENOENT') return { added: 0, poolSize: pool.length };
        throw new Error(
          `ppo-league.refresh: cannot stat snapshot manifest ${snapshotManifest} ` +
            `(${err.code ?? err.message}). Check --snapshot-manifest / the producer's --snapshot-dir.`
        );
      }
      if (stat.mtimeMs === manifestMtimeMs) return { added: 0, poolSize: pool.length };

      const manifest = JSON.parse(readFileSync(snapshotManifest, 'utf8'));
      if (!SUPPORTED_ENCODING_VERSIONS.includes(manifest.encodingVersion)) {
        throw new Error(
          `ppo-league.refresh: snapshot manifest encodingVersion ${manifest.encodingVersion} not in ` +
            `supported set [${SUPPORTED_ENCODING_VERSIONS.join(', ')}] (${snapshotManifest}). The run ` +
            `must freeze its encoding — re-export the snapshots against a supported encoding.`
        );
      }

      const dir = dirname(snapshotManifest);

      const seenFresh = new Set();
      const fresh = (manifest.snapshots ?? [])
        .filter(s => {
          if (loadedIds.has(s.id) || seenFresh.has(s.id)) return false;
          seenFresh.add(s.id);
          return true;
        })
        .sort((a, b) => a.step - b.step);

      let added = 0;
      for (const snap of fresh) {
        const weightsPath = resolve(dir, snap.weights);
        const loaded = await loadSnapshot(snap, weightsPath, 'refresh');
        loadedIds.add(snap.id);
        if (!loaded) {
          refreshSkips++;
          process.stderr.write(
            `[ppo-league] refresh: snapshot ${snap.id} weights gone before import (${weightsPath}); ` +
              `skipped (producer GC race). refreshSkips=${refreshSkips}.\n`
          );
          continue;
        }
        pool.push(loaded);
        added++;
      }
      // Evict only from the live pool. Retain ids to prevent re-import.
      if (pool.length > poolCap) pool.splice(0, pool.length - poolCap);
      // Commit the timestamp only after a clean poll, so a failure can retry.
      manifestMtimeMs = stat.mtimeMs;
      return { added, poolSize: pool.length };
    },

    stats() {
      const total = decisiveGames + truncatedGames;
      return {
        poolSize: pool.length,
        loadedSnapshots: loadedIds.size,
        bookSize: store.size(),
        decisiveGames,
        truncatedGames,
        decisiveRate: total > 0 ? decisiveGames / total : 0,
        noSeatBeatGames,
        episodeCount,
        refreshSkips,
      };
    },

    toJSON() {
      return {
        version: STATE_SCHEMA_VERSION,
        encodingVersion: ENCODING_VERSION,
        fingerprint,
        decisiveGames,
        truncatedGames,
        episodeCount,
        refreshSkips,
        noSeatBeatGames,
        warnedNoSeatBeat,
        storeKind: store.kind,
        book: store.toJSON(),
        pool: pool.map(s => ({ id: s.id, step: s.step, weightsPath: s.weightsPath })),
        loadedIds: [...loadedIds],
      };
    },

    async restore(state) {
      if (!state || state.version !== STATE_SCHEMA_VERSION) {
        throw new Error(
          `ppo-league.restore: unknown checkpoint version ${state?.version} (expected ${STATE_SCHEMA_VERSION}).`
        );
      }

      if (!SUPPORTED_ENCODING_VERSIONS.includes(state.encodingVersion)) {
        throw new Error(
          `ppo-league.restore: checkpoint encodingVersion ${state.encodingVersion} not in supported ` +
            `set [${SUPPORTED_ENCODING_VERSIONS.join(', ')}]. The run must freeze its encoding — ` +
            `re-export the snapshots / start a fresh run against a supported encoding.`
        );
      }
      const fp = state.fingerprint;
      const fpOk =
        fp &&
        Object.keys(fingerprint).every(key =>
          key === 'baselineIds'
            ? Array.isArray(fp.baselineIds) &&
              fp.baselineIds.length === baselineIds.length &&
              fp.baselineIds.every((id, i) => id === baselineIds[i])
            : fp[key] === fingerprint[key]
        );
      if (!fpOk) {
        throw new Error(
          `ppo-league.restore: checkpoint fingerprint ${JSON.stringify(fp)} != this league's ` +
            `${JSON.stringify(fingerprint)}. A resume must use the same league config (count/learnerSeat/` +
            `poolCap/reserveBaselines/pfspEpsilon/pfspK/opponents) — sampling and eviction would diverge.`
        );
      }
      if (state.storeKind !== store.kind) {
        throw new Error(
          `ppo-league.restore: checkpoint storeKind "${state.storeKind}" != this league's store ` +
            `"${store.kind}". The win-rate book is serialized differently per backend — a backend ` +
            `switch on resume would silently zero the book. Relaunch with the same --snapshot-store.`
        );
      }

      // Build the new pool before mutating live state. A garbage-collected
      // checkpoint entry stays in loadedIds, just like an evicted snapshot.
      const nextPool = [];
      let droppedPool = 0;
      for (const snap of state.pool ?? []) {
        const loaded = await loadSnapshot(snap, snap.weightsPath, 'restore');
        if (loaded) nextPool.push(loaded);
        else {
          droppedPool++;
          process.stderr.write(
            `[ppo-league] restore: snapshot ${snap.id} weights gone (${snap.weightsPath}); ` +
              'dropped from the live pool, id retained.\n'
          );
        }
      }
      store.restore(state.book);
      decisiveGames = state.decisiveGames ?? 0;
      truncatedGames = state.truncatedGames ?? 0;

      episodeCount = state.episodeCount ?? decisiveGames + truncatedGames;
      refreshSkips = state.refreshSkips ?? 0;
      noSeatBeatGames = state.noSeatBeatGames ?? 0;
      warnedNoSeatBeat = state.warnedNoSeatBeat ?? false;
      manifestMtimeMs = -1;
      pool.length = 0;
      pool.push(...nextPool);
      loadedIds.clear();
      for (const id of state.loadedIds ?? []) loadedIds.add(id);
      return { restoredPool: pool.length, droppedPool, bookSize: store.size() };
    },
  };
}
