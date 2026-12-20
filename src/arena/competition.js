/**
 * Run a browser competition with the same rules, rankings and error reporting
 * as the headless runners. Only progress counts, the summary and the last
 * replay leave the worker.
 */
import { runArena } from './arenaRunner.js';
import { PLAYER_VISIBLE_BOTS } from './competitiveBots.js';
import { assertNoHandicap } from './matchRunner.js';
import { createReplay } from './replayFormat.js';
import { runRoundRobin, runSingleElimination } from './tournament.js';

/**
 * @param {Object} request
 * @param {'arena'|'round-robin'|'single-elimination'} request.mode
 * @param {string[]} request.botIds - Selected bots in any order
 * @param {number} request.games - Arena games or tournament games per matchup
 * @param {number} request.baseSeed
 * @param {(completed: number) => void} [onProgress] - Attempt count, including failures
 */
export function runCompetition(request, onProgress) {
  assertNoHandicap(request, 'runCompetition');
  const { mode, botIds, games, baseSeed } = request;
  if (!Array.isArray(botIds) || botIds.length < 2) throw new Error('Choose at least two bots.');
  // Keep seeded seats stable when a bot is deselected and then reselected.
  const bots = PLAYER_VISIBLE_BOTS.filter(bot => botIds.includes(bot.id));
  if (bots.length !== botIds.length) throw new Error('Choose distinct bots from the roster.');
  if (!Number.isSafeInteger(games) || games < 1) throw new Error('Choose a positive game count.');
  if (!Number.isSafeInteger(baseSeed)) throw new Error('Invalid competition seed.');

  let completed = 0;
  let replay = null;
  function complete(match) {
    if (match) {
      try {
        replay = createReplay(
          match,
          match.botStats.map(bot => bot.name)
        );
      } catch (err) {
        // Keep the standings and the most recent replay that did succeed.
        console.warn('[Competition] Replay creation failed:', err);
      }
    }
    completed++;
    onProgress?.(completed);
  }

  const config = { bots, baseSeed, retainMatches: false };
  if (mode === 'arena') {
    const {
      bots: rows,
      flagged,
      totalGames,
      failedGames,
      aborted,
      avgTurns,
    } = runArena({
      ...config,
      gameCount: games,
      onGameComplete: (_, match) => complete(match),
    });
    return { bots: rows, flagged, totalGames, failedGames, aborted, avgTurns, replay };
  }

  if (mode !== 'round-robin' && mode !== 'single-elimination') {
    throw new Error('Unknown competition format.');
  }
  const tournament = {
    ...config,
    onMatchComplete: (_round, _index, match) => complete(match),
    onMatchFailed: () => complete(null),
  };
  // Round-robin uses the runner's all-player default. Only elimination pairs bots.
  const { standings, flagged, totalGames, failedGames, champion } =
    mode === 'round-robin'
      ? runRoundRobin({ ...tournament, gamesPerPairing: games })
      : runSingleElimination({ ...tournament, gamesPerRound: games });
  return { bots: standings, flagged, totalGames, failedGames, champion, replay };
}
