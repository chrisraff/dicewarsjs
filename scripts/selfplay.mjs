#!/usr/bin/env node

import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { pipeline } from 'node:stream/promises';
import {
  DEFAULT_FIELD,
  expandFieldTokens,
  resolveSeats,
  runFileShard,
  aggregateStats,
  chunkSeeds,
  rangeToSeeds,
} from './lib/selfplay-core.mjs';
import {
  cliArgs,
  integerArg,
  colors,
  printTable,
  ROOT,
  displayPath,
  cliError,
} from './lib/cli-args.mjs';
import { DEFAULT_MAX_TURNS } from '../src/arena/matchRunner.js';

const WORKER_URL = new URL('./lib/selfplay-worker.mjs', import.meta.url);

const args = cliArgs(['seed-start', 'seed-count', 'games', 'max-turns', 'workers', 'bots', 'out'], {
  switches: ['help', 'no-write'],
});

if (args.help) {
  printHelp();
  process.exit(0);
}

const seedStart = integerArg(args, 'seed-start', 1, Number.MIN_SAFE_INTEGER);
const seedCount = integerArg(args, 'seed-count', args.games ?? 1000);
if (!Number.isSafeInteger(seedStart + (seedCount - 1)))
  cliError('Seed range exceeds safe integers.');
const maxTurns = integerArg(args, 'max-turns', DEFAULT_MAX_TURNS);
const cpuCount = os.cpus().length;
let workers = integerArg(args, 'workers', Math.max(1, Math.floor(cpuCount / 2)));
if (workers > cpuCount) {
  console.warn(
    `Warning: --workers ${workers} exceeds ${cpuCount} CPU cores; oversubscription will slow each worker.`
  );
}
// No point spawning more workers than games.
workers = Math.min(workers, seedCount);

const fieldNames = (args.bots ?? DEFAULT_FIELD.join(','))
  .split(',')
  .map(s => s.trim())
  .filter(Boolean);

let baseSeats;
let bots;
try {
  baseSeats = expandFieldTokens(fieldNames);
  bots = resolveSeats(baseSeats);
} catch (err) {
  cliError(err.message);
}
if (bots.length < 2) {
  cliError('Need at least 2 bots for a self-play field.');
}
const botNames = bots.map(b => b.name);

const outPath = args['no-write']
  ? null
  : path.resolve(
      ROOT,
      args.out ?? `data/selfplay/selfplay-seed-${seedStart}-${seedStart + seedCount - 1}.jsonl`
    );

console.log(
  `${colors.bold}Self-play data generation${colors.reset}\n` +
    `  Field:   ${botNames.join(', ')}\n` +
    `  Seeds:   ${seedStart}..${seedStart + seedCount - 1} (${seedCount} games)\n` +
    `  Workers: ${workers} of ${cpuCount} cores\n` +
    `  Output:  ${outPath ? displayPath(outPath) : '(none — throughput only)'}\n`
);

const startTime = Date.now();
const progress = n => process.stdout.write(`\rGames: ${n}/${seedCount}`);
let scratch;
try {
  // Publish only a usable run. A failed shard or merge cannot truncate an
  // earlier corpus or collide with a neighbouring run's files.
  if (outPath) {
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    scratch = fs.mkdtempSync(path.join(path.dirname(outPath), '.selfplay-'));
  }
  const output = scratch ? path.join(scratch, 'result') : null;
  const { summaries, aborted } =
    workers === 1
      ? runFileShard(
          { bots, seeds: rangeToSeeds(seedStart, seedCount), maxTurns, outPath: output },
          p => progress(p.done)
        )
      : await runPool(output);
  process.stdout.write('\n\n');
  const stats = aggregateStats(summaries, botNames);
  report(stats, (Date.now() - startTime) / 1000);
  if (aborted)
    throw new Error('Run aborted: excessive game failures (likely a misconfigured field).');
  if (outPath) {
    if (!stats.cleanGames) throw new Error('No clean games were produced.');
    fs.renameSync(output, outPath);
    const sizeMb = fs.statSync(outPath).size / 1e6;
    console.log(
      `\n${colors.green}Wrote ${stats.cleanGames} trajectories (${sizeMb.toFixed(1)} MB) to ${displayPath(outPath)}${colors.reset}`
    );
  }
} catch (err) {
  console.error(`\n${colors.red}Self-play run failed: ${err.message}${colors.reset}`);
  if (err.workerStack) console.error(err.workerStack);
  process.exitCode = 1;
} finally {
  if (scratch) fs.rmSync(scratch, { recursive: true, force: true });
}

// Each worker owns a contiguous seed range. Promise.all preserves shard
// order even if the last worker finishes first.
async function runPool(output) {
  const shards = chunkSeeds(seedStart, seedCount, workers);
  const parts = shards.map((_, i) => (output ? `${output}.part${i}` : null));
  const spawned = [];
  const counts = new Array(shards.length).fill(0);

  function startWorker(seeds, workerId) {
    return new Promise((resolve, reject) => {
      const worker = new Worker(WORKER_URL, {
        workerData: { workerId, seeds, baseSeats, maxTurns, outPath: parts[workerId] },
      });
      spawned.push(worker);
      worker.once('error', reject);
      const onExit = code =>
        reject(new Error(`worker ${workerId} exited before completing (code ${code})`));
      worker.once('exit', onExit);
      worker.on('message', msg => {
        if (msg.type === 'progress') {
          counts[workerId] = msg.done;
          progress(counts.reduce((a, b) => a + b, 0));
        } else if (msg.type === 'done') {
          worker.off('exit', onExit);
          resolve(msg);
        } else if (msg.type === 'error') {
          const err = new Error(`worker ${workerId}: ${msg.message}`);
          err.workerStack = msg.stack;
          reject(err);
        }
      });
    });
  }

  try {
    const results = await Promise.all(shards.map(startWorker));
    if (output) {
      async function* orderedParts() {
        for (const part of parts) yield* fs.createReadStream(part);
      }
      await pipeline(orderedParts(), fs.createWriteStream(output));
    }
    return { summaries: results.flatMap(r => r.summaries), aborted: results.some(r => r.aborted) };
  } finally {
    // A worker may still hold an open part file after a sibling failed.
    await Promise.allSettled(spawned.map(worker => worker.terminate()));
  }
}

function report(stats, elapsedSec) {
  const gamesPerSec = elapsedSec > 0 ? stats.totalGames / elapsedSec : 0;
  const perWorker = gamesPerSec / workers;

  console.log(`${colors.bold}Throughput${colors.reset}`);
  console.log(`  ${stats.totalGames} games in ${elapsedSec.toFixed(1)}s`);
  console.log(
    `  ${gamesPerSec.toFixed(1)} games/s total · ${perWorker.toFixed(1)} games/s/worker (${workers} worker(s))\n`
  );

  const q = stats.quarantineBySignal;
  const breakdown =
    stats.quarantinedGames > 0
      ? ` [errors:${q.errors} invalidMoves:${q.invalidMoves} maxMovesHit:${q.maxMovesHit} failed:${q.failed}]`
      : '';
  const cleanPct = (stats.cleanRate * 100).toFixed(2);
  console.log(`${colors.bold}Data quality (D-14 forced-end quarantine)${colors.reset}`);
  console.log(
    `  Clean: ${stats.cleanGames} (${cleanPct}%) · Quarantined: ${stats.quarantinedGames}${breakdown}`
  );

  if (stats.failedGames > 0 && stats.failureSamples.length > 0) {
    console.log(`  ${colors.red}runMatch threw — distinct failure messages:${colors.reset}`);
    for (const f of stats.failureSamples) {
      console.log(
        `    ${colors.red}×${f.count}${colors.reset} (first seed ${f.firstSeed}): ${f.error}`
      );
    }
    const sampled = stats.failureSamples.reduce((n, f) => n + f.count, 0);
    if (stats.failedGames > sampled) {
      console.log(`    …and ${stats.failedGames - sampled} more in other message group(s)`);
    }
  }

  const a = stats.actionCounts;
  console.log(
    `  Action-count/game (clean): min ${a.min} · p50 ${a.p50} · mean ${a.mean} · p95 ${a.p95} · max ${a.max}\n`
  );

  console.log(`${colors.bold}Field (clean games, ELO order)${colors.reset}`);
  const header = ['Rank', 'Bot', 'ELO', 'Wins', 'Win%'];
  const rows = stats.bots.map((b, i) => [
    String(i + 1),
    b.name,
    String(b.elo),
    String(b.wins),
    `${(b.winRate * 100).toFixed(1)}%`,
  ]);
  printTable([header, ...rows], { right: true, indent: '  ' });
}

function printHelp() {
  console.log(`Parallel self-play data generation (ML-bot Phase 1, task 5)

Usage:
  npm run selfplay -- [options]

Options:
  --bots <names>        Comma-separated field (default: ${DEFAULT_FIELD.join(',')}).
                        A token may use an <count>x<Bot> multiplier, e.g. "7xLookahead"
                        for a 7-player mirror (pure self-play). Duplicate seats are
                        tracked independently as "<Bot>#1", "<Bot>#2", … in the ELO table.
  --seed-start <n>      First seed in the range (default: 1)
  --seed-count <n>      Number of games/seeds to run (default: 1000; alias: --games)
  --workers <n>         Worker threads (default: ~50% of cores = ${Math.max(1, Math.floor(os.cpus().length / 2))})
  --max-turns <n>       Stalemate cap per game (default: ${DEFAULT_MAX_TURNS})
  --out <path>          Output JSONL (default: data/selfplay/selfplay-seed-<start>-<end>.jsonl)
  --no-write            Run games for throughput only; write no JSONL
  --help                Show this help

Exit code: non-zero if the run aborts (excessive game failures) or a write run produces
zero clean games — so pipeline callers can trust it.

Shard across machines by giving each a disjoint --seed-start/--seed-count and a
distinct --out; the resulting JSONL files concatenate losslessly.`);
}
