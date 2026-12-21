import { runMatch } from '../../src/arena/matchRunner.js';
import {
  encodeObservationForInference,
  scaledPlacementFromRank,
} from '../../src/arena/encodeObservation.js';
import { DEFAULT_AREA_MAX, GAME_PHASES } from '../../src/engine/constants.js';

/** Display name for the learner seat in the bots roster. */
export const LEARNER_NAME = 'ppo-learner';

// Only this private sentinel may turn a failed match into a terminal result.
const LEARNER_ELIMINATED = new Error('runSelfPlayEpisode: learner eliminated (episode terminal)');

/** The last edge always means STOP. Reject wire desynchronization before indexing. */
export function decodeAction(encoded, idx) {
  const n = encoded.moves.length;
  if (encoded.moves[n - 1] !== null) {
    throw new Error(
      'decodeAction: trailing edge is not STOP (moves[last] !== null) — encoder layout changed.'
    );
  }
  if (!Number.isInteger(idx) || idx < 0 || idx >= n) {
    throw new Error(
      `decodeAction: action index ${idx} out of range [0, ${n}) — learner/env desync, not a recoverable move.`
    );
  }
  return encoded.moves[idx];
}

// runMatch calls learner and opponent bots synchronously. The server supplies
// a blocking chooseAction, while in-process callers can choose directly.
export function makeLearnerBot({ maxAreas, chooseAction, onObservation } = {}) {
  if (!Number.isInteger(maxAreas) || maxAreas <= 0) {
    throw new Error(`makeLearnerBot: maxAreas must be a positive integer, got ${maxAreas}.`);
  }
  if (typeof chooseAction !== 'function') {
    throw new Error('makeLearnerBot: chooseAction must be a function.');
  }
  const ctx = { maxAreas };
  return function learnerBot(botState) {
    const encoded = encodeObservationForInference(botState, ctx);
    if (onObservation) onObservation(encoded, botState);
    const idx = chooseAction(encoded, botState);
    return decodeAction(encoded, idx);
  };
}

// Episodes use the default map. A failed encode inside the bot would count
// as a lost turn, silently training on forfeits without sending a frame.
export function checkEpisodeWidth(maxAreas) {
  if (!Number.isInteger(maxAreas) || maxAreas < DEFAULT_AREA_MAX) {
    throw new Error(
      `PPO --max-areas must be an integer >= ${DEFAULT_AREA_MAX} for the default map, got ${maxAreas}.`
    );
  }
}

/**
 * Run a seeded match with the learner inserted among the opponents. With
 * terminateOnElimination, stop at the learner's loss, including a loss before
 * its first decision. Only a surviving learner at the turn cap is truncated.
 *
 * @param {object} cfg
 * @param {number} cfg.seed
 * @param {{name: string, fn: Function}[]} cfg.opponents
 * @param {number} cfg.learnerSeat
 * @param {number} cfg.maxAreas
 * @param {number} [cfg.maxTurns]
 * @param {(encoded: object, state: object) => number} cfg.chooseAction
 * @param {Function} [cfg.onObservation]
 * @param {Function} [cfg.onStart]
 * @param {Function} [cfg.onTurn]
 * @param {boolean} [cfg.terminateOnElimination]
 */
export function runSelfPlayEpisode(cfg) {
  const { seed, opponents, learnerSeat, maxTurns, onStart, onTurn, terminateOnElimination } = cfg;

  if (!Number.isFinite(seed)) {
    throw new Error(
      `runSelfPlayEpisode: seed must be a finite number (training mode), got ${seed}.`
    );
  }
  if (!Array.isArray(opponents) || opponents.length === 0) {
    throw new Error('runSelfPlayEpisode: opponents must be a non-empty array.');
  }
  const playerCount = opponents.length + 1;
  if (!Number.isInteger(learnerSeat) || learnerSeat < 0 || learnerSeat >= playerCount) {
    throw new Error(
      `runSelfPlayEpisode: learnerSeat ${learnerSeat} out of range [0, ${playerCount}).`
    );
  }

  checkEpisodeWidth(cfg.maxAreas);
  const learner = { name: LEARNER_NAME, fn: makeLearnerBot(cfg) };
  const seen = new Map();
  const bots = [];
  let opponent = 0;
  for (let i = 0; i < playerCount; i++) {
    const bot = i === learnerSeat ? learner : opponents[opponent++];
    if (typeof bot?.fn !== 'function') {
      throw new Error(`runSelfPlayEpisode: opponent at slot ${i} is missing a fn.`);
    }
    // runMatch requires unique names even when the same policy fills several seats.
    const count = (seen.get(bot.name) ?? 0) + 1;
    seen.set(bot.name, count);
    bots.push({ name: count === 1 ? bot.name : `${bot.name}#${count}`, fn: bot.fn });
  }

  let previousPlayers;
  let match;
  function stopAtElimination(turnCount, state, currentPlayerId) {
    // The server's disconnect check and reward tracker must see the last turn.
    onTurn?.(turnCount, state, currentPlayerId);
    if (state.players[learnerSeat].eliminated) {
      match = {
        winner: state.winner,
        finalState: state,
        turnCount,
        placements: null,
        botStats: null,
      };
      throw LEARNER_ELIMINATED;
    }
    // Immutable engine snapshots let us identify same-turn eliminations without
    // copying the set of dead seats after every turn.
    previousPlayers = state.players;
  }

  try {
    match = runMatch({
      bots,
      seed,
      maxTurns,
      recordHistory: false,
      onStart,
      onTurn: terminateOnElimination ? stopAtElimination : onTurn,
    });
  } catch (err) {
    if (err !== LEARNER_ELIMINATED) throw err;
  }

  const { winner, finalState, turnCount, placements, botStats } = match;
  const seatBeat = new Array(playerCount).fill(null);
  let rank = 0;
  if (placements) {
    rank = placements.indexOf(learnerSeat);
    for (let i = 0; i < placements.length; i++) {
      if (i !== rank) seatBeat[placements[i]] = Number(i > rank);
    }
  } else {
    // The learner outlives earlier casualties. runMatch reverses the ascending
    // seat order of simultaneous eliminations, so higher seat ids outrank it.
    for (const { id, eliminated } of finalState.players) {
      if (id === learnerSeat) continue;
      const beaten = eliminated && (previousPlayers?.[id].eliminated || id < learnerSeat);
      seatBeat[id] = Number(beaten);
      if (!beaten) rank++;
    }
  }

  return {
    winner,
    won: Number(winner === learnerSeat),
    placement: scaledPlacementFromRank(rank, playerCount),
    placements,
    seatBeat,
    turnCount,
    learnerSeat,
    playerCount,
    eliminated: !placements,
    truncated: !!placements && finalState.phase !== GAME_PHASES.GAME_OVER,
    finalState,
    botStats,
  };
}
