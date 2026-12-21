import { shouldAbort } from '../../src/arena/botErrorReport.js';
import { meanCi } from './stats.mjs';

// Last strategy change (#133). The earlier D-7 reference predates press-to-close.
export const LOOKAHEAD_PIN = 'ff416ae';

export const DEFAULT_CANDIDATE_NAME = 'Candidate';

// One independent sample per seed block, paired within the same games.
export function pairedDelta(a, b) {
  if (a.length !== b.length) {
    throw new Error(`pairedDelta: length mismatch (${a.length} vs ${b.length})`);
  }
  if (a.length < 2) {
    throw new Error('pairedDelta: need >= 2 runs for a confidence interval');
  }
  const diffs = a.map((v, i) => v - b[i]);
  const { mean, ci } = meanCi(diffs);
  return { mean, ci, lo: mean - ci, hi: mean + ci };
}

export function classifyGate({ lo, hi }) {
  if (lo > 0) return 'BEAT';
  if (hi < 0) return 'BEHIND';
  return 'TIE';
}

/** Human-readable one-liner for a gate verdict. */
export function verdictLine(verdict, delta) {
  const d = `${delta.mean >= 0 ? '+' : ''}${delta.mean.toFixed(1)} ± ${delta.ci.toFixed(1)} pp`;
  switch (verdict) {
    case 'BEAT':
      return `✅ BEAT — candidate is significantly ahead of the bar (Δwin% ${d}, CI above 0). Gate PASSES.`;
    case 'BEHIND':
      return `❌ BEHIND — candidate is significantly behind the bar (Δwin% ${d}, CI below 0).`;
    default:
      return `~ TIE — no significant win% edge (Δwin% ${d}, CI spans 0). Gate is OPEN.`;
  }
}

// Keep the frozen PPO seat in the reference field and exclude playable personas.
// A separate bar checkpoint adds a seat, changing the absolute win rates.
export function gateOpponents(bots) {
  return bots.filter(b => b.name !== 'BC' && !b.persona).map(({ name, fn }) => ({ name, fn }));
}

export function buildGateField(
  builtInBots,
  candidateFn,
  candidateName,
  barName = 'Lookahead',
  barFn = undefined
) {
  const base = gateOpponents(builtInBots);
  if (barFn) {
    if (base.some(b => b.name === barName)) {
      throw new Error(
        `loaded bar name "${barName}" collides with a built-in bot — pick a distinct name`
      );
    }
    base.push({ name: barName, fn: barFn });
  } else if (!base.some(b => b.name === barName)) {
    throw new Error(`gate bar "${barName}" missing from the built-in field`);
  }
  if (base.some(b => b.name === candidateName)) {
    throw new Error(`candidate name "${candidateName}" collides with a field bot`);
  }
  return [...base, { name: candidateName, fn: candidateFn }];
}

export function rotatedField(field, r) {
  const start = ((-r % field.length) + field.length) % field.length;
  return field.slice(start).concat(field.slice(0, start));
}

// Round to complete rotation sets so every bot gets each seat on the same map.
export function sweepPlan(fieldSize, gamesPerRun) {
  const seedsPerRun = Math.max(1, Math.round(gamesPerRun / fieldSize));
  const gamesPerRunActual = seedsPerRun * fieldSize;
  const stride = Math.max(1_000_000, gamesPerRunActual * 1000);
  return { seedsPerRun, gamesPerRunActual, stride };
}

// Gate, curve and ML round-robin use the same seeds, seating and failure
// accounting. Results are independent of the caller's choice of tally names.
export async function runGateSweep({
  field,
  matchFn,
  runs,
  gamesPerRun,
  seedBase = 0,
  tallyNames,
  onRunComplete,
  onMatchError,
}) {
  if (typeof matchFn !== 'function') throw new Error('runGateSweep: matchFn is required');
  if (!Number.isFinite(runs) || runs < 1) throw new Error('runGateSweep: runs must be >= 1');
  if (!Number.isFinite(gamesPerRun) || gamesPerRun < 1) {
    throw new Error('runGateSweep: gamesPerRun must be >= 1');
  }
  if (!Number.isFinite(seedBase)) throw new Error('runGateSweep: seedBase must be a finite number');
  if (!Array.isArray(tallyNames) || tallyNames.length === 0) {
    throw new Error('runGateSweep: tallyNames must be a non-empty array');
  }
  const fieldNames = new Set(field.map(b => b.name));
  for (const t of tallyNames) {
    if (!fieldNames.has(t)) {
      throw new Error(
        `runGateSweep: tally name "${t}" is not in the field ` +
          `(${field.map(b => b.name).join(', ')}) — references must be tallied IN-field, never seated`
      );
    }
  }

  const N = field.length;
  const { seedsPerRun, gamesPerRunActual, stride } = sweepPlan(N, gamesPerRun);

  function byBot(make) {
    return Object.fromEntries(tallyNames.map(name => [name, make()]));
  }
  const perRun = byBot(() => ({ winPct: [], avgPlacement: [], attackWinRate: [], top2Pct: [] }));
  const errorTotals = byBot(() => ({
    errors: 0,
    turns: 0,
    attacks: 0,
    invalidMoves: 0,
    maxMovesHit: 0,
  }));
  let totalTurns = 0;
  let stalemates = 0;
  let failedGames = 0;
  let attempts = 0;
  let games = 0;

  for (let run = 0; run < runs; run++) {
    const tally = byBot(() => ({ wins: 0, placementSum: 0, attacks: 0, attackWins: 0, top2: 0 }));
    let runGames = 0;
    for (let s = 0; s < seedsPerRun; s++) {
      const seed = (seedBase + run) * stride + s + 1;
      for (let r = 0; r < N; r++) {
        attempts++;
        let res;
        try {
          res = matchFn({ bots: rotatedField(field, r), seed, recordHistory: false });
        } catch (err) {
          failedGames++;
          if (shouldAbort(failedGames, attempts)) {
            throw new Error(`${failedGames}/${attempts} matches failed (>50%).`);
          }
          onMatchError?.({ seed, rotation: r, error: err });
          continue;
        }
        runGames++;
        games++;
        totalTurns += res.turnCount ?? 0;
        if (res.winnerName === null) stalemates++;
        for (const t of tallyNames) {
          const rec = tally[t];
          if (res.winnerName === t) rec.wins++;
          const stat = res.botStats.find(b => b.name === t);
          if (!stat)
            throw new Error(`runGateSweep: tallied bot "${t}" missing from match botStats`);
          rec.placementSum += stat.placement;
          if (stat.placement <= 2) rec.top2++;
          rec.attacks += stat.attacksMade;
          rec.attackWins += stat.attacksWon;
          const et = errorTotals[t];
          et.errors += stat.errors;
          et.invalidMoves += stat.invalidMoves;
          et.turns += stat.turns;
          et.attacks += stat.attacksMade;
          et.maxMovesHit += stat.maxMovesHit ?? 0;
        }
      }
    }
    if (runGames === 0) {
      throw new Error(
        `run ${run + 1} completed 0 of ${gamesPerRunActual} attempted games ` +
          `— win% (and the verdict) would be NaN.`
      );
    }
    for (const t of tallyNames) {
      const rec = tally[t];
      perRun[t].winPct.push((rec.wins / runGames) * 100);
      perRun[t].top2Pct.push((rec.top2 / runGames) * 100);
      perRun[t].avgPlacement.push(rec.placementSum / runGames);
      perRun[t].attackWinRate.push(rec.attacks > 0 ? rec.attackWins / rec.attacks : 0);
    }
    onRunComplete?.(run + 1, runs);
    // Give a long-running curve a chance to process signals between blocks.
    await new Promise(resolve => setImmediate(resolve));
  }

  return {
    perRun,
    totalTurns,
    stalemates,
    errorTotals,
    games,
    failedGames,
    attempts,
    seedsPerRun,
    gamesPerRunActual,
    stride,
  };
}

export function missingWeightsHelp(weightsPath) {
  return [
    `No PPO weights at ${weightsPath}. See scripts/shodan/RUNBOOK.md §5.`,
    'Export a current checkpoint from ml/ and keep its fixture beside it:',
    '  python -m dicewars_bc.export_weights --ckpt runs/ppo-v3-warm/ppo.pt --out trial.weights.js --fixture trial.fixture.json --no-packed',
    'From the repository root:',
    '  npm run ppo:gate -- --weights ml/trial.weights.js --name Trial',
  ].join('\n');
}
