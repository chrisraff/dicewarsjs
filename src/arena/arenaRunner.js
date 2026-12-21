import { shouldAbort } from './botErrorReport.js';
import { runMatch, validateField } from './matchRunner.js';
import { createArenaAccumulator, accumulateMatch, finalizeArenaStats } from './arenaAccumulator.js';

/**
 * @typedef {Object} ArenaBotStat
 * @property {string} name            - Bot name
 * @property {number} wins            - Total wins
 * @property {number} gamesPlayed     - Total games played
 * @property {number} avgPlacement    - Average placement (1-based)
 * @property {number} avgTerritories  - Average final territories
 * @property {number} avgAttacks      - Average attacks per game
 * @property {number} attackWinRate   - Attack success rate (0–1)
 * @property {number} elo             - Current ELO rating
 * @property {number} errors          - Total turns that ended in an error (forced-end signal —
 *   a non-zero count means this bot's win%/ELO may not be a meaningful measurement; see #53)
 * @property {number} invalidMoves    - Total invalid moves attempted across the run
 * @property {number} maxMovesHit     - Total turns force-ended by the per-turn move cap
 */

/**
 * @typedef {Object} ArenaResult
 * @property {ArenaBotStat[]}                   bots       - Aggregated bot stats
 * @property {import('./botErrorReport.js').FlaggedBot[]} flagged - Bots whose turn-level
 *   error fraction exceeded the threshold — their win%/ELO is not a meaningful measurement.
 *   Empty in a clean run. Callers route this to durable leaderboards / UI badges so a broken
 *   bot can't masquerade as a real result past `console.warn` (#53, #92).
 * @property {number}                           totalGames   - Total games completed
 * @property {number}                           failedGames  - Games that threw errors
 * @property {boolean}                          aborted      - True if the run bailed after
 *   the match failure rate exceeded 50%
 * @property {number}                           avgTurns     - Average turns per game
 * @property {import('./matchRunner.js').MatchResult[]} matches - Individual match results
 */

/**
 * Run an arena: multiple matches between bots with stats aggregation.
 *
 * @param {Object} config
 * @param {Array<{name: string, fn: Function}>} config.bots - Bot configurations
 * @param {number} [config.gameCount=100]    - Number of games to run
 * @param {number} [config.baseSeed=1]       - Base seed (each game uses baseSeed + gameIndex)
 * @param {number} [config.maxTurns=500]     - Max turns per game
 * @param {Function} [config.onGameComplete] - Callback: (gameIndex, matchResult) after each game
 * @param {boolean} [config.retainMatches=true] - Set false to stream results to onGameComplete
 *   without retaining every final board and history in the returned matches array.
 * @param {Object<string, number>} [config.initialRatings] - Starting ELO ratings by bot name
 * @param {boolean} [config.recordHistory] - Set false to skip growing history copies.
 * @param {boolean} [config.recordTrajectory] - Keep compact actions and terminal labels.
 * @param {Function} [config.onStep] - Stream full observations for each decision.
 * @returns {ArenaResult}
 * @throws {Error} If `config.handicap` is set — arena ELO is always unhandicapped.
 */
export function runArena(config) {
  const {
    bots,
    gameCount = 100,
    baseSeed = 1,
    maxTurns,
    onGameComplete,
    retainMatches = true,
    initialRatings,
    recordHistory,
    recordTrajectory,
    onStep,
  } = config;

  validateField(config, 'runArena');
  const matches = [];

  const acc = createArenaAccumulator(bots, initialRatings);

  let totalTurns = 0;
  let totalGames = 0;
  let failedGames = 0;
  let aborted = false;

  for (let i = 0; i < gameCount; i++) {
    let result;
    try {
      result = runMatch({
        bots,
        seed: baseSeed + i,
        maxTurns,
        recordHistory,
        recordTrajectory,
        onStep,
      });
    } catch (err) {
      console.error(`[Arena] Match ${i} failed (seed ${baseSeed + i}):`, err.message);
      failedGames++;
      onGameComplete?.(i, null);

      // Abort if failure rate exceeds 50% after at least 5 attempts
      const gamesAttempted = i + 1;
      if (shouldAbort(failedGames, gamesAttempted)) {
        console.warn(
          `[Arena] Aborting: ${failedGames}/${gamesAttempted} games failed (>50% failure rate)`
        );
        aborted = true;
        break;
      }
      continue;
    }

    if (retainMatches) matches.push(result);
    totalGames++;
    totalTurns += result.turnCount;

    accumulateMatch(acc, result);

    onGameComplete?.(i, result);
  }

  const { bots: botStats, flagged } = finalizeArenaStats(acc, bots);

  return {
    bots: botStats,
    flagged,
    totalGames,
    failedGames,
    aborted,
    avgTurns: totalGames > 0 ? +(totalTurns / totalGames).toFixed(1) : 0,
    matches,
  };
}
