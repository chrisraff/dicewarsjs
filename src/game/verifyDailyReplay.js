// Verify against the UTC recipe and the original bot. Never trust submitted
// owners, dice, battle results, metadata or scores. This module runs in a Worker.
import { createGame } from '../engine/GameRunner.js';
import { applyAction, isValidAttack } from '../engine/StateManager.js';
import {
  ACTION_TYPES,
  GAME_PHASES,
  MAX_GAME_TURNS,
  MAX_MOVES_PER_TURN,
  MAX_CONSECUTIVE_INVALID,
} from '../engine/constants.js';
import { runAI } from '../engine/AIAdapter.js';
import { ai_default } from '../ai/ai_default.js';
import { SUPPORTED_REPLAY_VERSIONS } from '../arena/replayFormat.js';
import { resolveMapSize } from '../utils/config.js';
import { isPlainObject } from './dailySubmission.js';
import { createDailyChallenge } from './dailyChallenge.js';
import { createMatchJournal, recordMatchStep, finishMatchJournal } from './matchJournal.js';

/** Seat the human always plays in a daily game (`aiAssignments[0] === null`). */
export const HUMAN_SEAT = 0;

export { MAX_GAME_TURNS };

// Bound CPU before simulation, independently of the Worker's request byte limit.
// Measured long games take under four actions per turn. Allow ten across the cap.
export const MAX_REPLAY_ACTIONS = 3000;

// The replay's whitelisted board fields, with handicap checked separately.
export const BOARD_FIELDS = [
  'seed',
  'playerCount',
  'mapWidth',
  'mapHeight',
  'maxAreas',
  'dicePerArea',
];

/**
 * @typedef {Object} VerifiedResult
 * @property {true}    ok
 * @property {boolean} won      - Human conquered the board
 * @property {boolean} drew     - Human was still playing at the turn cap
 * @property {number}  turns    - Human turns, as the journal counts them
 * @property {number}  attacks  - Human attacks resolved
 * @property {number}  captures - Human attacks that took a territory
 */

/**
 * @typedef {Object} RejectedResult
 * @property {false}  ok
 * @property {'wrong_board'|'unverifiable'|'not_finished'} code
 * @property {string} message - Player-readable reason
 */

/** @returns {RejectedResult} */
function reject(code, message) {
  return { ok: false, code, message };
}

/**
 * @param {string} date - YYYY-MM-DD in UTC
 * @param {Object} replay - Untrusted v1/v2 recording
 * @param {{maxTurns?:number}} [options] - Tests can lower the browser turn cap.
 * @returns {VerifiedResult|RejectedResult}
 */
export function verifyDailyReplay(date, replay, options = {}) {
  try {
    return runVerification(date, replay, options);
  } catch (err) {
    // A malformed request gets a verdict even if a property read or engine step throws.
    return reject('unverifiable', `Replay could not be verified: ${err.message}`);
  }
}

/** @returns {VerifiedResult|RejectedResult} */
function runVerification(date, replay, options) {
  const maxTurns = Math.min(options.maxTurns ?? MAX_GAME_TURNS, MAX_GAME_TURNS);

  if (!isPlainObject(replay)) {
    return reject('unverifiable', 'Replay is missing or is not an object.');
  }
  if (!SUPPORTED_REPLAY_VERSIONS.includes(replay.version)) {
    return reject(
      'wrong_board',
      `Unsupported replay version ${JSON.stringify(replay.version)}; this build reads ${SUPPORTED_REPLAY_VERSIONS.join(', ')}.`
    );
  }
  if (!isPlainObject(replay.config)) {
    return reject('unverifiable', 'Replay is missing its game config.');
  }
  if (!Array.isArray(replay.actions)) {
    return reject('unverifiable', 'Replay is missing its action list.');
  }
  if (replay.actions.length > MAX_REPLAY_ACTIONS) {
    return reject(
      'unverifiable',
      `Replay is too long: ${replay.actions.length} actions (limit ${MAX_REPLAY_ACTIONS}).`
    );
  }

  let challenge;
  try {
    challenge = createDailyChallenge(date);
  } catch (err) {
    return reject('wrong_board', err.message);
  }

  // Changing the recipe requires changing the opponent simulation too.
  const seats = challenge.aiAssignments;
  if (
    !Array.isArray(seats) ||
    seats.length !== challenge.playerCount ||
    seats[HUMAN_SEAT] !== null ||
    seats.some((bot, seat) => seat !== HUMAN_SEAT && bot !== 'ai_default') ||
    challenge.difficulty !== 'standard' ||
    challenge.luck !== 0
  ) {
    throw new Error(
      `the daily recipe changed (${JSON.stringify({
        aiAssignments: seats,
        difficulty: challenge.difficulty,
        luck: challenge.luck,
      })}); verifyDailyReplay hard-codes seat ${HUMAN_SEAT} + ai_default on fair dice and must be updated to match`
    );
  }

  // Recreate the board without accumulating an unused second action log.
  const reference = createGame({
    playerCount: challenge.playerCount,
    ...resolveMapSize(challenge.mapSize),
    handicap: null,
    seed: challenge.seed,
    recordHistory: false,
  });

  for (const field of BOARD_FIELDS) {
    if (replay.config[field] !== reference.config[field]) {
      return reject(
        'wrong_board',
        `Replay is from a different board: ${field} is ${JSON.stringify(replay.config[field])}, ` +
          `expected ${JSON.stringify(reference.config[field])} for ${date}.`
      );
    }
  }
  if (replay.config.handicap != null) {
    return reject(
      'wrong_board',
      'Daily Conquest is played on fair dice; this replay is handicapped.'
    );
  }

  return simulate(reference, replay.actions, maxTurns);
}

function simulate(state, actions, maxTurns) {
  let journal = createMatchJournal(state, HUMAN_SEAT);
  if (!journal) return reject('wrong_board', `Board has no seat ${HUMAN_SEAT} to verify.`);
  let drew = false;
  let attempts = 0;

  // Match the controller's per-turn decision budget. Invalid decisions are
  // never recorded. Each successful attack starts a fresh invalid-move streak.
  function opponentAction() {
    let invalid = 0;
    while (attempts < MAX_MOVES_PER_TURN) {
      attempts++;
      const move = runAI(state, ai_default);
      if (!move) break;
      if (isValidAttack(state, move.from, move.to)) {
        return { type: ACTION_TYPES.ATTACK, from: move.from, to: move.to };
      }
      if (++invalid >= MAX_CONSECUTIVE_INVALID) break;
    }
    return { type: ACTION_TYPES.END_TURN };
  }

  for (let index = 0; index < actions.length; index++) {
    const recorded = actions[index];
    const human = state.turnOrder[state.currentPlayerIndex] === HUMAN_SEAT;
    let action;
    if (human) {
      if (!recorded || typeof recorded !== 'object') {
        return reject('unverifiable', 'Malformed action.');
      }
      const { type } = recorded;
      if (type === ACTION_TYPES.END_TURN) action = { type };
      else if (type === ACTION_TYPES.ATTACK) {
        action = { type, from: recorded.from, to: recorded.to };
      } else {
        return reject('unverifiable', `Unknown action type ${JSON.stringify(type)}.`);
      }
    } else {
      action = opponentAction();
      if (action.type === ACTION_TYPES.END_TURN) {
        if (recorded?.type !== action.type) {
          return reject(
            'unverifiable',
            `Expected the opponent's turn to end here, found ${JSON.stringify(recorded)}.`
          );
        }
      } else if (
        recorded?.type !== action.type ||
        recorded.from !== action.from ||
        recorded.to !== action.to
      ) {
        return reject(
          'unverifiable',
          `Opponent move ${JSON.stringify(recorded)} does not match the move ` +
            `${JSON.stringify(action)} this board produces.`
        );
      }
    }

    const before = state;
    try {
      state = applyAction(state, action);
    } catch (err) {
      return reject('unverifiable', `Illegal move in the replay: ${err.message}`);
    }
    journal = recordMatchStep(journal, before, state);
    const turnEnded = action.type === ACTION_TYPES.END_TURN;
    if (turnEnded) attempts = 0;
    const conquered = state.phase === GAME_PHASES.GAME_OVER;
    const atLimit = turnEnded && state.turnsTaken >= maxTurns;

    // Freeze a loss at elimination but still verify every spectated move.
    if (!journal.finished && (conquered || atLimit || state.players[HUMAN_SEAT].eliminated)) {
      journal = finishMatchJournal(journal, state);
      drew = atLimit && !conquered;
    }
    if ((conquered || atLimit) && index + 1 < actions.length) {
      return reject(
        'unverifiable',
        `Replay carries ${actions.length - index - 1} extra action(s) after the game ended.`
      );
    }
  }

  if (!journal.finished) {
    return reject(
      'not_finished',
      'Replay stops before the game ended — an abandoned attempt is not a result.'
    );
  }
  const { won, turns, attacks, captures } = journal;
  return { ok: true, won, drew, turns, attacks, captures };
}
