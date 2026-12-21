// Shared game loop for the fixed-field throughput probe and both PFSP league passes.
// Drive the actual env without the Python socket so timings isolate simulation cost.
import { mulberry32 } from '../../src/engine/rng.js';
import { runSelfPlayEpisode } from './ppo-env.mjs';

export { mulberry32 };

export function makeStubChooseAction(mode, prng) {
  if (mode === 'stop') return encoded => encoded.moves.length - 1;
  if (mode === 'random') {
    return encoded => {
      const n = encoded.moves.length;
      return Math.min(n - 1, Math.floor(prng() * n));
    };
  }
  throw new Error(`makeStubChooseAction: unknown learner mode "${mode}" (expected random|stop).`);
}

// Nearest rank over the bounded histogram. The caller reports overflow separately,
// since an observed maximum below an overflowing cap is only a lower bound.
export function percentilesFromHist(hist, ps) {
  let total = 0;
  let weighted = 0;
  let max = 0;
  for (let k = 0; k < hist.length; k++) {
    total += hist[k];
    if (hist[k] > 0) {
      weighted += k * hist[k];
      max = k;
    }
  }
  const out = { max, mean: total ? weighted / total : 0, total };
  let cumulative = 0;
  let k = 0;
  for (const p of [...ps].sort((a, b) => a - b)) {
    const rank = Math.ceil((p / 100) * total);
    while (k < hist.length && cumulative < rank) cumulative += hist[k++];
    out[p] = rank > total ? max : Math.max(0, k - 1);
  }
  return out;
}

export function recommendMaxEdges(p100) {
  let size = 8;
  while (size < p100) size *= 2;
  return size;
}

export function splitEpisodes(total, n) {
  const base = Math.floor(total / n);
  const extra = total % n;
  return Array.from({ length: n }, (_, i) => base + (i < extra ? 1 : 0));
}

export function projectBudget(stepsPerSec) {
  const steps12h = stepsPerSec * 12 * 3600;
  return { steps12h, verdict: steps12h >= 2e6 ? 'GREEN' : steps12h >= 5e5 ? 'YELLOW' : 'RED' };
}

// The fixed field repeats across episodes. A league instead draws a fresh field per
// seed, and may update the PFSP book after each game. Keep a single learner RNG
// stream per shard in both cases.
export function runProbeShard({
  seats,
  learner,
  learnerSeat,
  maxAreas,
  maxTurns,
  seedBase,
  episodes,
  prngSeed,
  maxEdgesCap,
  league,
  record,
  terminateOnElimination,
  chooseAction = makeStubChooseAction(learner, mulberry32(prngSeed)),
}) {
  const botMs = new Map();
  const botCalls = new Map();
  function timedSeats(opponents, drawn) {
    return opponents.map((seat, i) => {
      // Fixed seats use #n, league baselines use @n. Group all snapshot IDs together.
      const base =
        drawn?.[i].kind === 'snapshot'
          ? 'snapshot'
          : seat.name.replace(drawn ? /@\d+$/ : /#\d+$/, '');
      return {
        name: seat.name,
        fn(state) {
          const start = performance.now();
          try {
            return seat.fn(state);
          } finally {
            botMs.set(base, (botMs.get(base) || 0) + (performance.now() - start));
            botCalls.set(base, (botCalls.get(base) || 0) + 1);
          }
        },
      };
    });
  }

  const fixedSeats = league ? null : timedSeats(seats);
  const hist = new Array(maxEdgesCap).fill(0);
  let overflow = 0;
  let learnerDecisions = 0;
  function onObservation(encoded) {
    const n = encoded.moves.length;
    learnerDecisions++;
    if (n < hist.length) hist[n]++;
    else overflow++;
  }

  let totalTurns = 0;
  let wins = 0;
  let eliminations = 0;
  let globalDecisive = 0;
  let episodesRun = 0;
  const start = performance.now();
  for (; episodesRun < episodes; episodesRun++) {
    const seed = seedBase + episodesRun;
    const field = league?.draw(seed);
    const result = runSelfPlayEpisode({
      seed,
      opponents: fixedSeats ?? timedSeats(field.opponents, field.drawn),
      learnerSeat,
      maxAreas,
      maxTurns,
      chooseAction,
      onObservation,
      terminateOnElimination: league ? terminateOnElimination : true,
    });
    totalTurns += result.turnCount;
    wins += result.won;
    if (result.eliminated) eliminations++;
    if (result.winner !== null) globalDecisive++;
    if (league && record) league.recordResult(field.drawn, result);
  }

  const elapsedMs = performance.now() - start;
  return {
    elapsedMs,
    episodesRun,
    totalTurns,
    learnerDecisions,
    wins,
    eliminations,
    ...(league && { globalDecisive }),
    hist,
    overflow,
    botMs: Object.fromEntries(botMs),
    botCalls: Object.fromEntries(botCalls),
    ...(league && { leagueStats: league.stats() }),
  };
}

// Elapsed time is a property of each concurrent shard, never an additive counter.
export function mergeShards(shards) {
  const result = {
    hist: [],
    learnerDecisions: 0,
    totalTurns: 0,
    episodesRun: 0,
    wins: 0,
    eliminations: 0,
    overflow: 0,
    botMs: {},
    botCalls: {},
  };
  for (const s of shards) {
    result.learnerDecisions += s.learnerDecisions;
    result.totalTurns += s.totalTurns;
    result.episodesRun += s.episodesRun;
    result.wins += s.wins;
    result.eliminations += s.eliminations || 0;
    result.overflow += s.overflow;
    for (let k = 0; k < s.hist.length; k++) result.hist[k] = (result.hist[k] || 0) + s.hist[k];
    for (const group of ['botMs', 'botCalls']) {
      const counts = result[group];
      for (const [bot, value] of Object.entries(s[group])) counts[bot] = (counts[bot] || 0) + value;
    }
  }
  return result;
}
