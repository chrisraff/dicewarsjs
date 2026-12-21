import { createGame } from '../engine/GameRunner.js';
import { applyAction, getValidMoves } from '../engine/StateManager.js';
import { ACTION_TYPES } from '../engine/constants.js';
import { createBotState } from './botState.js';
import { createReplayFromActions, parseReplayJson } from './replayFormat.js';

// Version of the observation that can be reconstructed from each action.
export const OBSERVATION_SCHEMA_VERSION = 1;

export const STOP = Object.freeze({ type: ACTION_TYPES.END_TURN });

export const isStopMove = move => move?.type === ACTION_TYPES.END_TURN;

/**
 * @typedef {Object} TrajectoryStep
 * @property {number} playerId    - Player who made the decision
 * @property {number} turnNumber  - Engine turn number at the decision
 * @property {import('./types.js').BotState} observation - Sanitized board the bot saw (before the action)
 * @property {Array<Object>} legalMoves - getValidMoves() output plus a trailing STOP sentinel
 * @property {{from:number,to:number}|{type:'END_TURN'}} chosenMove - The applied move (STOP === end turn)
 * @property {{won:boolean}|null} outcome - ATTACK result (won/lost); null for STOP
 *
 * @typedef {import('./replayFormat.js').Replay & {
 *   observationSchemaVersion: number,
 *   metadata: import('./replayFormat.js').ReplayMetadata & { placements: number[] }
 * }} TrajectoryRecord
 */

// Live onStep and offline corpus expansion share this producer. Drop the
// per-decision random function so the observation survives JSON round trips.
export function buildStep(state, action, nextState, cached) {
  const playerId = state.turnOrder[state.currentPlayerIndex];
  const isAttack = action.type === ACTION_TYPES.ATTACK;
  const observation = { ...(cached?.observation ?? createBotState(state, playerId)) };
  delete observation.random;
  return Object.freeze({
    playerId,
    turnNumber: state.turnNumber,
    observation: Object.freeze(observation),
    legalMoves: cached?.legalMoves ?? [...getValidMoves(state), STOP],
    chosenMove: isAttack ? { from: action.from, to: action.to } : STOP,
    outcome: isAttack ? { won: nextState.areas[action.to].owner === playerId } : null,
  });
}

// Only actions and terminal labels belong to the saved trajectory (D-13).
// Derive the full decision inputs on demand, never retain every board in a match.
export function createTrajectory(actions, config, { placements, ...metadata }) {
  const replay = createReplayFromActions(actions, config, metadata);
  return {
    ...replay,
    observationSchemaVersion: OBSERVATION_SCHEMA_VERSION,
    metadata: { ...replay.metadata, placements },
  };
}

// Replay every action to advance the RNG, but only materialize the requested
// seats' observations. A corpus can stream a single decision at a time.
export function* replaySteps(replay, seats) {
  let state = createGame({ ...replay.config, recordHistory: false });
  for (let i = 0; i < replay.actions.length; i++) {
    const action = replay.actions[i];
    let nextState;
    try {
      nextState = applyAction(state, action);
    } catch (err) {
      throw new Error(
        `Trajectory re-derivation failed at action ${i} (${JSON.stringify(action)}): ${err.message}`,
        { cause: err }
      );
    }
    if (!seats || seats.includes(state.turnOrder[state.currentPlayerIndex])) {
      yield buildStep(state, action, nextState);
    }
    state = nextState;
  }
}

/** @returns {TrajectoryStep[]} */
export function trajectoryFromReplay(replay) {
  return [...replaySteps(replay)];
}

export function serializeTrajectory(record) {
  return JSON.stringify(record);
}

/** Parse one JSONL record, including the labels used for training. */
export function deserializeTrajectory(line) {
  const record = parseReplayJson(line, 'trajectory');
  if (record.observationSchemaVersion !== OBSERVATION_SCHEMA_VERSION) {
    throw new Error(`Unsupported observation schema version: ${record.observationSchemaVersion}`);
  }
  const { config, actions, metadata } = record;
  const { seed, playerCount, handicap } = config;
  if (!Number.isFinite(seed)) {
    throw new Error(`Invalid trajectory data: config.seed must be a finite number, got ${seed}`);
  }
  if (!Number.isInteger(playerCount) || playerCount < 2) {
    throw new Error(
      `Invalid trajectory data: config.playerCount must be an integer >= 2, got ${playerCount}`
    );
  }
  for (const field of ['mapWidth', 'mapHeight', 'maxAreas', 'dicePerArea']) {
    const value = config[field];
    const valid = field === 'dicePerArea' ? Number.isFinite(value) : Number.isInteger(value);
    if (!valid || value <= 0 || (field === 'maxAreas' && value < 2)) {
      throw new Error(
        `Invalid trajectory data: config.${field} must be a positive number, got ${value}`
      );
    }
  }
  if (handicap != null) {
    throw new Error(
      `Invalid trajectory data: handicapped games are not valid training data — the encoder has no handicap feature, so the net cannot see the changed odds (got ${JSON.stringify(handicap)})`
    );
  }

  const { winner, placements } = metadata;
  const isSeat = p => Number.isInteger(p) && p >= 0 && p < playerCount;
  if (winner !== null && !isSeat(winner)) {
    throw new Error(
      `Invalid trajectory data: metadata.winner must be null or an integer in [0, ${playerCount}), got ${winner}`
    );
  }
  if (
    !Array.isArray(placements) ||
    placements.length !== playerCount ||
    !placements.every(isSeat) ||
    new Set(placements).size !== playerCount
  ) {
    throw new Error(
      `Invalid trajectory data: metadata.placements must be a length-${playerCount} permutation of player indices, got ${JSON.stringify(placements)}`
    );
  }

  // Shape errors name the index now. The engine checks legality on replay.
  actions.forEach((action, i) => {
    if (!action || (action.type !== ACTION_TYPES.ATTACK && action.type !== ACTION_TYPES.END_TURN)) {
      throw new Error(`Invalid trajectory data: action ${i} has invalid type ${action?.type}`);
    }
    if (
      action.type === ACTION_TYPES.ATTACK &&
      (!Number.isInteger(action.from) ||
        action.from < 0 ||
        !Number.isInteger(action.to) ||
        action.to < 0)
    ) {
      throw new Error(
        `Invalid trajectory data: ATTACK action ${i} has invalid from/to (${action.from}→${action.to})`
      );
    }
  });

  return record;
}
