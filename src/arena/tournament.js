import { runMatch, validateField } from './matchRunner.js';
import { createArenaAccumulator, accumulateMatch, flaggedBots } from './arenaAccumulator.js';

/**
 * @typedef {Object} TournamentResult
 * @property {'round-robin'|'single-elimination'} type
 * @property {Object[]} standings - Ordered by points, then Elo.
 * @property {import('./botErrorReport.js').FlaggedBot[]} flagged
 * @property {Array<Array<{botNames:string[], playerIndices:number[], result:import('./matchRunner.js').MatchResult}>>} rounds
 * @property {number} totalGames
 * @property {number} failedGames
 * @property {string|null} champion - Elimination follows the bracket even when the points leader differs.
 */

// Yield only complete combinations. Streaming a round robin never has to
// materialize the full set of pairings or keep prior match histories.
function* pairings(count, size, start = 0, seats = []) {
  if (seats.length === size) {
    yield [...seats];
    return;
  }
  for (let i = start; i <= count - (size - seats.length); i++) {
    seats.push(i);
    yield* pairings(count, size, i + 1, seats);
    seats.pop();
  }
}

// Both formats share seed order, per-game callbacks, retention and scoring.
function tournament(config, type) {
  const {
    bots,
    baseSeed = 1,
    maxTurns,
    onMatchComplete,
    onMatchFailed,
    retainMatches = true,
    recordHistory,
    recordTrajectory,
  } = config;
  const knockout = type === 'single-elimination';
  validateField(config, knockout ? 'runSingleElimination' : 'runRoundRobin');
  const acc = createArenaAccumulator(bots);
  const rounds = [];
  let seed = baseSeed;
  let totalGames = 0;
  let failedGames = 0;

  function playSeries(indices, games) {
    const field = indices.map(i => bots[i]);
    const round = rounds.length - 1;
    const wins = new Array(field.length).fill(0);
    for (let game = 0; game < games; game++) {
      const matchSeed = seed++;
      let result;
      try {
        result = runMatch({
          bots: field,
          seed: matchSeed,
          maxTurns,
          recordHistory,
          recordTrajectory,
        });
      } catch (err) {
        const label = knockout ? 'Elimination' : 'Round-robin';
        console.error(`[Tournament] ${label} match failed (seed ${matchSeed}):`, err.message);
        failedGames++;
        onMatchFailed?.(round, game, err);
        continue;
      }
      totalGames++;
      accumulateMatch(acc, result);
      if (result.winner !== null) wins[result.winner]++;
      if (retainMatches)
        rounds[round].push({
          botNames: field.map(b => b.name),
          playerIndices: [...indices],
          result,
        });
      onMatchComplete?.(round, game, result);
    }
    return wins;
  }

  let champion;
  if (knockout) {
    let bracket = bots.map((_, i) => i);
    while (bracket.length > 1) {
      rounds.push([]);
      const next = [];
      for (let i = 0; i < bracket.length; i += 2) {
        const a = bracket[i];
        const b = bracket[i + 1];
        if (b === undefined) {
          next.push(a); // Unpaired last seat gets a bye.
          continue;
        }
        const [left, right] = playSeries([a, b], config.gamesPerRound ?? 3);
        const difference = left - right || acc.ratings[bots[a].name] - acc.ratings[bots[b].name];
        next.push(difference >= 0 ? a : b);
      }
      bracket = next;
    }
    champion = bots[bracket[0]]?.name ?? null;
  } else {
    const size = config.playersPerGame ?? bots.length;
    if (!Number.isInteger(size) || size < 1) {
      throw new RangeError('playersPerGame must be a positive integer');
    }
    for (const indices of pairings(bots.length, Math.min(size, bots.length))) {
      rounds.push([]);
      playSeries(indices, config.gamesPerPairing ?? 3);
    }
  }

  const standings = bots
    .map(({ name }) => {
      const { wins, draws, gamesPlayed, errors, invalidMoves, maxMovesHit } = acc.accum[name];
      return {
        name,
        wins,
        losses: gamesPlayed - wins - draws,
        gamesPlayed,
        elo: acc.ratings[name],
        points: 3 * wins + draws,
        errors,
        invalidMoves,
        maxMovesHit,
      };
    })
    .sort((a, b) => b.points - a.points || b.elo - a.elo);

  return {
    type,
    standings,
    flagged: flaggedBots(acc, bots, { label: '[Tournament]' }),
    rounds,
    totalGames,
    failedGames,
    champion: knockout ? champion : (standings[0]?.name ?? null),
  };
}

/** Play each combination of playersPerGame seats, all bots by default. */
export function runRoundRobin(config) {
  return tournament(config, 'round-robin');
}

/** Play gamesPerRound matches per pairing, breaking tied series by Elo. */
export function runSingleElimination(config) {
  return tournament(config, 'single-elimination');
}
