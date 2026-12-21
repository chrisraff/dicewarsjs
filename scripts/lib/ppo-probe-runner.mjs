// CLI orchestration shared by the fixed-field, league and concurrent-arm probes.
import { Worker } from 'node:worker_threads';
import { percentilesFromHist, recommendMaxEdges, splitEpisodes } from './ppo-probe-core.mjs';
import { expandFieldTokens } from './selfplay-core.mjs';

export const REALISTIC_FIELD = 'Lookahead,Strategist,Expectimax,4xBC';
export const MAX_EDGES_CAP = 1500; // Covers the all-pairs bound and sb3-contrib #247's ~1400 zone.
export const fmtInt = n => Math.round(n).toLocaleString('en-US');
export const fmtM = n => `${(n / 1e6).toFixed(2)}M`;
export const mixSeed = (base, shard) => (base ^ ((shard + 1) * 0x9e3779b1)) >>> 0;

export function probeSeats(csv, learnerSeat) {
  const names = expandFieldTokens(
    csv
      .split(',')
      .map(s => s.trim())
      .filter(Boolean)
  );
  if (!names.length) {
    throw new Error('--opponents resolved to an empty field — give at least one opponent seat.');
  }
  const players = names.length + 1;
  if (learnerSeat < 0 || learnerSeat >= players) {
    throw new Error(`--learner-seat ${learnerSeat} out of range for an ${players}-player game.`);
  }
  return names;
}

// A worker may exit without emitting 'error'. Reject on a premature exit so a
// missing result cannot stall a run or quietly lower the measured budget.
export function runProbeWorker(url, workerData) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(url, { workerData });
    const onExit = code => {
      const name = workerData.leagueOpts ? 'league-probe' : 'probe';
      reject(new Error(`${name} worker exited (code ${code}) before posting a result.`));
    };
    worker.once('exit', onExit);
    worker.once('error', reject);
    worker.once('message', result => {
      worker.off('exit', onExit);
      worker.terminate();
      resolve(result);
    });
  });
}

export async function runEpisodeShards(cfg, local, workerUrl) {
  const { episodes, seedBase, workers } = cfg;
  const common = { ...cfg, maxEdgesCap: MAX_EDGES_CAP };
  // Stream 0 belongs to the in-process learner. Workers historically used 1..N.
  // Each shard owns contiguous episode seeds independent of the learner stream.
  if (workers <= 1) {
    const start = performance.now();
    const shard = await local({ ...common, prngSeed: mixSeed(seedBase, 0) });
    return { shards: [shard], wallMs: performance.now() - start };
  }
  const sizes = splitEpisodes(episodes, workers);
  let next = seedBase;
  const start = performance.now();
  const jobs = [];
  for (const [index, size] of sizes.entries()) {
    if (size === 0) continue;
    jobs.push(
      runProbeWorker(workerUrl, {
        ...common,
        seedBase: next,
        episodes: size,
        prngSeed: mixSeed(seedBase, index + 1),
      })
    );
    next += size;
  }
  const shards = await Promise.all(jobs);
  return { shards, wallMs: performance.now() - start };
}

// The caller chooses the clock. Fixed-field measurements include cold start,
// whereas PFSP estimates sustained throughput from the slowest simulation loop.
export function probeMetrics(merged, seconds) {
  const { episodesRun, learnerDecisions, overflow, botMs, botCalls } = merged;
  const edge = percentilesFromHist(merged.hist, [50, 90, 99, 100]);
  const botBreakdown = Object.entries(botMs)
    .map(([base, totalMs]) => {
      const calls = botCalls[base];
      return { base, totalMs, calls, avgMs: calls ? totalMs / calls : 0 };
    })
    .sort((a, b) => b.totalMs - a.totalMs);

  // A disabled league pass has zero games. Preserve its zero-valued rates.
  const perGame = total => (!episodesRun && merged.leagueStats ? 0 : total / episodesRun);
  return {
    stepsPerSec: learnerDecisions / seconds,
    gamesPerSec: episodesRun / seconds,
    learnerWinPct: perGame(100 * merged.wins),
    learnerElimPct: perGame(100 * merged.eliminations),
    decisionsPerGame: perGame(learnerDecisions),
    turnsPerGame: perGame(merged.totalTurns),
    numEdges: { p50: edge[50], p90: edge[90], p99: edge[99], p100: edge[100], mean: edge.mean },
    recMaxEdges: recommendMaxEdges(edge[100]),
    overflow,
    botBreakdown,
  };
}
