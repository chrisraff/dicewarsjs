/**
 * Measure the real PFSP sampler using tiny modules that re-export the shipped
 * BC/PPO policies. Keep both decisive rates separate (D-23). Pass A books
 * learner wins and eliminations, like the trainer. Pass B leaves the book
 * untouched and runs through to an outright winner or the turn cap.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  ENCODING_VERSION,
  assertPolicyEncodingCompatible,
} from '../../src/arena/encodeObservation.js';
import { argmax, forward } from '../../src/ai/bcForward.js';
import { BC_POLICY as PPO_POLICY } from '../../src/ai/ppoPolicyWeights.js';
import { BC_POLICY as BC_POLICY_WEIGHTS } from '../../src/ai/bcPolicyWeights.js';

import { makeLeague } from './ppo-league.mjs';
import { mergeShards, runProbeShard, splitEpisodes } from './ppo-probe-core.mjs';

export {
  mulberry32,
  percentilesFromHist,
  projectBudget,
  recommendMaxEdges,
  splitEpisodes,
} from './ppo-probe-core.mjs';

// Distinct policies give PFSP a non-uniform win-rate book to sample from.
const POLICIES = { ppo: PPO_POLICY, bc: BC_POLICY_WEIGHTS };
const POLICY_URLS = {
  ppo: new URL('../../src/ai/ppoPolicyWeights.js', import.meta.url).href,
  bc: new URL('../../src/ai/bcPolicyWeights.js', import.meta.url).href,
};

// Use the game's greedy decision rule. A random learner tends to die early,
// inflating the learner-relative decisive rate and skewing the step budget.
export function makePolicyChooseAction(policy) {
  assertPolicyEncodingCompatible(policy, 'makePolicyChooseAction');
  return encoded => argmax(forward(policy, encoded).logits);
}
export function fieldShape(R, count, reserveDistinct) {
  const reserveCount = Math.min(R, count, reserveDistinct);
  return { reserveCount, pfspCount: count - reserveCount };
}

function tokens(csv) {
  return csv
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
}

export function reserveDistinctCount(baselineCsv) {
  const ids = new Set(tokens(baselineCsv));
  ids.delete('ai_bc');
  return ids.size;
}

// Counted mixes set their own pool size. Bare sources split the configured
// size evenly, with the first sources receiving the remainder.
export function buildProxySpecs({ poolSize, mix }) {
  const sources = tokens(mix ?? 'ppo,bc').map(token => {
    const match = /^(ppo|bc)(\d+)?$/.exec(token);
    if (!match)
      throw new Error(`buildProxySpecs: bad mix token "${token}" (expected ppo[N] | bc[N]).`);
    return { source: match[1], count: match[2] };
  });
  if (!sources.length) throw new Error('buildProxySpecs: empty --snapshot-mix.');
  const counted = sources[0].count !== undefined;
  if (sources.some(s => (s.count !== undefined) !== counted)) {
    throw new Error(
      'buildProxySpecs: mix tokens must be all-counted (ppo4,bc4) or all-bare (ppo,bc).'
    );
  }
  if (!counted && (!Number.isInteger(poolSize) || poolSize <= 0)) {
    throw new Error(`buildProxySpecs: poolSize must be a positive integer, got ${poolSize}.`);
  }
  const sizes = counted
    ? sources.map(s => Number(s.count))
    : splitEpisodes(poolSize, sources.length);
  const specs = [];
  for (const [index, { source }] of sources.entries()) {
    for (let i = 0; i < sizes[index]; i++) {
      const id = specs.length + 1; // Ascending steps give refresh() a deterministic FIFO order.
      specs.push({ id: `${source}-${id}`, step: id * 100, source });
    }
  }
  if (!specs.length) throw new Error('buildProxySpecs: resolved to zero snapshots.');
  return specs;
}

export function buildSnapshotManifest(dir, { specs, createdAt = 0 }) {
  if (!Array.isArray(specs) || specs.length === 0) {
    throw new Error('buildSnapshotManifest: specs must be a non-empty array.');
  }
  mkdirSync(dir, { recursive: true });
  const snapshots = specs.map(spec => {
    const url = POLICY_URLS[spec.source];
    if (!url) {
      throw new Error(`buildSnapshotManifest: unknown snapshot source "${spec.source}" (ppo|bc).`);
    }
    const weightsFile = `snap-${spec.id}.weights.js`;
    writeFileSync(
      join(dir, weightsFile),
      `// B5 probe re-export shim — points league.refresh() at the real ${spec.source} policy module.\n` +
        `export { BC_POLICY } from '${url}';\n`
    );
    return { id: spec.id, step: spec.step, weights: weightsFile, createdAt };
  });
  const manifestPath = join(dir, 'manifest.json');
  writeFileSync(
    manifestPath,
    JSON.stringify(
      {
        encodingVersion: ENCODING_VERSION,
        snapshots,
        latestStep: Math.max(...specs.map(s => s.step)),
      },
      null,
      2
    )
  );
  return manifestPath;
}

// Load once, outside the timed loop. Both a failed import and a FIFO eviction
// change the sampleable field, so verify the cumulative and live counts.
export async function runLeagueProbeShard(config) {
  const { manifestPath, leagueOpts, learnerSeat, expectedSnapshots } = config;
  const league = makeLeague({ ...leagueOpts, snapshotManifest: manifestPath, learnerSeat });
  await league.refresh(); // load the snapshot pool once — the manifest is static for the probe

  /*
   * Guard the one invariant every B5 number depends on: the snapshot pool actually loaded AND is fully
   * sampleable. Two distinct ways `draw()` could silently sample the wrong field:
   *   - 0 loaded → `draw()` falls through to the cycled BASELINE field, a completely different
   *     (cheap-heuristic) regime (`stats().loadedSnapshots`).
   *   - `poolCap < poolSize` → `refresh()` loads every snapshot (so `loadedSnapshots` still matches —
   *     it counts every id EVER imported) but FIFO-evicts the live `pool` down to `poolCap`, so `draw()`
   *     samples a SMALLER, skewed field than requested (`stats().poolSize`, the live sampleable set).
   * Either would lock a wrong budget with nothing failing loud, so assert BOTH equal the expected count
   * (the CLI also rejects `poolCap < poolSize` up front via `assertPoolCapFitsPool`; this is the
   * defense-in-depth at the measurement seam, and the only guard when `runLeagueProbeShard` is driven
   * directly with a custom `leagueOpts.poolCap`).
   */
  if (expectedSnapshots !== undefined) {
    const { loadedSnapshots, poolSize } = league.stats();
    if (loadedSnapshots !== expectedSnapshots || poolSize !== expectedSnapshots) {
      throw new Error(
        `runLeagueProbeShard: refresh() loaded ${loadedSnapshots} snapshots (live pool ${poolSize}), ` +
          `expected ${expectedSnapshots} (manifest ${manifestPath}). The probe would silently measure ` +
          `the wrong field (baseline fallback if 0 loaded, or an eviction-shrunk pool if poolCap < ` +
          `poolSize) — aborting so a wrong budget is never locked.`
      );
    }
  }

  const chooseAction =
    config.learner === 'policy'
      ? makePolicyChooseAction(POLICIES[config.learnerPolicySource] ?? PPO_POLICY)
      : undefined;
  return runProbeShard({ ...config, league, chooseAction });
}

export function mergeLeagueShards(shards) {
  const stats = {
    poolSize: 0,
    loadedSnapshots: 0,
    bookSize: 0,
    decisiveGames: 0,
    truncatedGames: 0,
    decisiveRate: 0,
    noSeatBeatGames: 0,
  };
  let globalDecisive = 0;
  for (const shard of shards) {
    globalDecisive += shard.globalDecisive;
    const local = shard.leagueStats;
    // All workers share the manifest, but maintain independent win-rate books.
    stats.poolSize = Math.max(stats.poolSize, local.poolSize);
    stats.loadedSnapshots = Math.max(stats.loadedSnapshots, local.loadedSnapshots);
    stats.bookSize += local.bookSize;
    stats.decisiveGames += local.decisiveGames;
    stats.truncatedGames += local.truncatedGames;
    stats.noSeatBeatGames += local.noSeatBeatGames;
  }
  // Unequal shard sizes require a ratio of totals.
  const games = stats.decisiveGames + stats.truncatedGames;
  if (games) stats.decisiveRate = stats.decisiveGames / games;
  return { ...mergeShards(shards), globalDecisive, leagueStats: stats };
}

// Concurrent workers finish when the slowest shard finishes. Exclude cold
// startup from this steady-state projection, falling back to wall time for empty runs.
export function steadyStateSec(shards, wallMs) {
  const steadyMs = Math.max(0, ...shards.map(s => s.elapsedMs).filter(ms => ms > 0));
  return (steadyMs > 0 ? steadyMs : wallMs) / 1000;
}
