import fs from 'node:fs';
import { shouldAbort } from '../../src/arena/botErrorReport.js';
import { runMatch, DEFAULT_MAX_TURNS } from '../../src/arena/matchRunner.js';
import { serializeTrajectory } from '../../src/arena/trajectoryExport.js';
import { BUILT_IN_BOTS } from '../../src/arena/builtInBots.js';
import { updateEloRatings, DEFAULT_RATING } from '../../src/arena/elo.js';

export const DEFAULT_FIELD = ['Strategist', 'Expectimax', 'Lookahead', 'Defensive'];

export function resolveBotsByName(names) {
  return names.map(rawName => {
    const name = rawName.trim();
    const bot = BUILT_IN_BOTS.find(b => b.name.toLowerCase() === name.toLowerCase());
    if (!bot) {
      throw new Error(
        `Unknown bot "${name}". Available: ${BUILT_IN_BOTS.map(b => b.name).join(', ')}`
      );
    }
    return { id: bot.id, name: bot.name, fn: bot.fn };
  });
}

export function expandFieldTokens(tokens) {
  const seats = [];
  for (const token of tokens) {
    const m = /^(\d+)x(.+)$/i.exec(token);
    if (!m) {
      seats.push(token);
      continue;
    }
    const count = Number(m[1]);
    const base = m[2].trim();
    if (!Number.isSafeInteger(count) || count < 1)
      throw new Error(`Invalid field multiplier "${token}": count must be >= 1.`);
    if (!base) throw new Error(`Invalid field multiplier "${token}": missing bot name.`);
    for (let i = 0; i < count; i++) seats.push(base);
  }
  return seats;
}

// Resolve case first so "Default,default" gets two distinct leaderboard seats.
export function resolveSeats(names) {
  const bots = resolveBotsByName(names);
  const counts = new Map();
  const seen = new Map();
  for (const { name } of bots) counts.set(name, (counts.get(name) ?? 0) + 1);
  return bots.map(({ name, fn }) => {
    if (counts.get(name) === 1) return { name, fn };
    const n = (seen.get(name) ?? 0) + 1;
    seen.set(name, n);
    return { name: `${name}#${n}`, fn };
  });
}

export function rangeToSeeds(start, count) {
  return Array.from({ length: count }, (_, i) => start + i);
}

export function chunkSeeds(start, count, n) {
  const base = Math.floor(count / n);
  const rem = count % n;
  const chunks = [];
  let next = start;
  for (let w = 0; w < n; w++) {
    const size = base + (w < rem ? 1 : 0);
    if (size > 0) {
      chunks.push(rangeToSeeds(next, size));
      next += size;
    }
  }
  return chunks;
}

// A forced end looks like a voluntary STOP in the lean record. Exclude the
// whole game from training and count the first reason in seat order (D-14).
function quarantineSignal(stats) {
  for (const seat of stats) {
    if (seat.errors > 0) return 'errors';
    if (seat.invalidMoves > 0) return 'invalidMoves';
    if (seat.maxMovesHit > 0) return 'maxMovesHit';
  }
  return null;
}

// The main thread retains just the fields needed to replay Elo in seed order.
export function generateShard({
  bots,
  seeds,
  maxTurns = DEFAULT_MAX_TURNS,
  write,
  onProgress,
  progressEvery = 0,
  runMatchFn = runMatch,
}) {
  const summaries = [];
  let written = 0;
  let quarantined = 0;
  let failed = 0;
  let aborted = false;

  for (let idx = 0; idx < seeds.length; idx++) {
    const seed = seeds[idx];

    let result;
    try {
      result = runMatchFn({
        bots,
        seed,
        maxTurns,
        recordHistory: false,
        recordTrajectory: true,
      });
    } catch (err) {
      failed++;
      summaries.push({ seed, quarantined: true, failed: true, error: err.message });
      const attempted = idx + 1;
      if (shouldAbort(failed, attempted)) {
        aborted = true;
        break;
      }
      continue;
    }

    const signal = quarantineSignal(result.botStats);
    if (signal === null) {
      write?.(`${serializeTrajectory(result.trajectory)}\n`);
      written++;
    } else {
      quarantined++;
    }

    summaries.push({
      seed,
      placements: result.placements,
      winner: result.winner,
      turnCount: result.turnCount,
      actionCount: result.trajectory.actions.length,
      quarantined: signal !== null,
      quarantineSignal: signal,
    });

    if (progressEvery && onProgress && idx + 1 < seeds.length && (idx + 1) % progressEvery === 0) {
      onProgress({ done: idx + 1, total: seeds.length, written, quarantined, failed });
    }
  }

  if (onProgress) {
    onProgress({ done: summaries.length, total: seeds.length, written, quarantined, failed });
  }

  return { summaries, written, quarantined, failed, aborted };
}

/** Linear-interpolated percentile of an already-sorted numeric array. */
function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const rank = (p / 100) * (sorted.length - 1);
  const lo = Math.floor(rank);
  const hi = Math.ceil(rank);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (rank - lo);
}

/** Cap on distinct failure-message groups surfaced by {@link aggregateStats}. */
const FAILURE_SAMPLE_LIMIT = 5;

export function aggregateStats(summaries, botNames) {
  if (new Set(botNames).size !== botNames.length) {
    throw new Error(
      `aggregateStats requires distinct bot names (ELO/wins are keyed by name); got [${botNames.join(', ')}]`
    );
  }

  const totalGames = summaries.length;
  const clean = summaries.filter(s => !s.quarantined);
  // Deterministic ELO order: replay clean games by ascending seed.
  clean.sort((a, b) => a.seed - b.seed);

  const quarantineBySignal = { errors: 0, invalidMoves: 0, maxMovesHit: 0, failed: 0 };
  const failureMessages = new Map();
  for (const s of summaries) {
    if (!s.quarantined) continue;
    if (s.failed) {
      quarantineBySignal.failed++;
      const msg = s.error || 'unknown error'; // a blank '' message must still be labeled (|| not ??)
      const prev = failureMessages.get(msg);
      if (prev) {
        prev.count++;
        prev.firstSeed = Math.min(prev.firstSeed, s.seed);
      } else {
        failureMessages.set(msg, { count: 1, firstSeed: s.seed });
      }
    } else if (s.quarantineSignal && s.quarantineSignal in quarantineBySignal) {
      quarantineBySignal[s.quarantineSignal]++;
    }
  }

  const failureSamples = [...failureMessages.entries()]
    .map(([error, { count, firstSeed }]) => ({ error, count, firstSeed }))
    .sort((a, b) => b.count - a.count || a.firstSeed - b.firstSeed)
    .slice(0, FAILURE_SAMPLE_LIMIT);

  const ratings = Object.create(null);
  const wins = Object.create(null);
  for (const name of botNames) {
    ratings[name] = DEFAULT_RATING;
    wins[name] = 0;
  }

  for (const game of clean) {
    const eloPlayers = game.placements.map(playerIdx => ({
      name: botNames[playerIdx],
      elo: ratings[botNames[playerIdx]],
    }));
    for (const r of updateEloRatings(eloPlayers)) {
      ratings[r.name] = r.elo;
    }
    if (game.winner != null) {
      wins[botNames[game.winner]]++;
    }
  }

  const actionCountsSorted = clean.map(g => g.actionCount).sort((a, b) => a - b);
  const meanActions =
    actionCountsSorted.length > 0
      ? actionCountsSorted.reduce((a, b) => a + b, 0) / actionCountsSorted.length
      : 0;

  const bots = botNames
    .map(name => ({
      name,
      wins: wins[name],
      gamesPlayed: clean.length,
      winRate: clean.length > 0 ? +(wins[name] / clean.length).toFixed(3) : 0,
      elo: Math.round(ratings[name]),
    }))
    .sort((a, b) => b.elo - a.elo);

  return {
    totalGames,
    cleanGames: clean.length,
    quarantinedGames: totalGames - clean.length,
    failedGames: quarantineBySignal.failed,
    cleanRate: totalGames > 0 ? +(clean.length / totalGames).toFixed(4) : 0,
    quarantineBySignal,
    failureSamples,
    actionCounts: {
      min: actionCountsSorted[0] ?? 0,
      p50: Math.round(percentile(actionCountsSorted, 50)),
      mean: +meanActions.toFixed(1),
      p95: Math.round(percentile(actionCountsSorted, 95)),
      max: actionCountsSorted[actionCountsSorted.length - 1] ?? 0,
    },
    bots,
  };
}

// Batch lines so large self-play runs do not issue a syscall per match.
export function makeFileWriter(outPath) {
  if (!outPath) {
    return { write: undefined, close: () => {} };
  }
  const fd = fs.openSync(outPath, 'w');
  let buf = [];
  let closed = false;
  const flush = () => {
    if (buf.length > 0) {
      fs.writeFileSync(fd, buf.join(''));
      buf = [];
    }
  };
  return {
    write: line => {
      buf.push(line);
      if (buf.length >= 256) flush();
    },
    close: () => {
      if (closed) return;
      closed = true;
      try {
        flush();
      } finally {
        fs.closeSync(fd);
      }
    },
  };
}

export function runFileShard({ bots, seeds, maxTurns, outPath }, onProgress) {
  const writer = makeFileWriter(outPath);
  try {
    return generateShard({
      bots,
      seeds,
      maxTurns,
      write: writer.write,
      onProgress,
      progressEvery: 50,
    });
  } finally {
    writer.close();
  }
}
