import { createGame, replayGame } from '../engine/GameRunner.js';

// Bump the writer on any format change. V2 records the luck handicap.
// Saved v1 games and training corpora predate it and replay with fair dice.
export const REPLAY_VERSION = 2;
export const SUPPORTED_REPLAY_VERSIONS = Object.freeze([1, 2]);

/**
 * @typedef {Object} Replay
 * @property {number}         version  - Format version (REPLAY_VERSION)
 * @property {Object}         config   - Game config { seed, playerCount, mapWidth, mapHeight, maxAreas, dicePerArea, handicap }
 * @property {CompactAction[]} actions  - Ordered list of game actions
 * @property {ReplayMetadata}  metadata - Summary metadata
 */

/**
 * @typedef {Object} CompactAction
 * @property {'ATTACK'|'END_TURN'} type
 * @property {number} [from] - Attacking territory ID (ATTACK only)
 * @property {number} [to]   - Defending territory ID (ATTACK only)
 */

/**
 * @typedef {Object} ReplayMetadata
 * @property {string[]}    bots      - Bot names by player index
 * @property {number|null} winner    - Winning player index
 * @property {number}      turnCount - Total turns played
 * @property {string}      timestamp - ISO 8601 creation time
 * @property {boolean}     [competition] - Use roster icons in the viewer (optional display hint)
 */

// Battle results are reproduced from the seed. Keep only replay inputs.
function compactHistory(history) {
  return history.map(({ type, from, to }) =>
    type === 'ATTACK' ? { type, from, to } : { type: 'END_TURN' }
  );
}

/** @returns {Replay} */
export function createReplay({ finalState, config, winner, turnCount, trajectory }, bots) {
  if (!finalState) throw new Error('Cannot create replay: match result has no finalState');
  const { seed, playerCount } = config;
  return createReplayFromActions(
    trajectory?.actions ?? compactHistory(finalState.history),
    { ...finalState.config, seed, playerCount },
    { bots, winner, turnCount }
  );
}

export function createReplayFromState(state, metadata = {}) {
  return createReplayFromActions(compactHistory(state.history), state.config, {
    bots: metadata.bots,
    winner: metadata.winner ?? state.winner,
    turnCount: metadata.turnCount ?? state.turnNumber,
  });
}

// Trajectories supply actions directly because training can disable state.history.
// Only these config fields affect replay, even if the game has extra UI settings.
export function createReplayFromActions(actions, config, metadata = {}) {
  return {
    version: REPLAY_VERSION,
    config: {
      seed: config.seed,
      playerCount: config.playerCount,
      mapWidth: config.mapWidth,
      mapHeight: config.mapHeight,
      maxAreas: config.maxAreas,
      dicePerArea: config.dicePerArea,
      /*
       * The luck handicap changes how battles are rolled, so it must survive the
       * whitelist or a handicapped game replays as a different game (the same
       * failure mode dicePerArea had). Normalized to null so every v2 replay
       * states its handicap explicitly.
       */
      handicap: config.handicap ?? null,
    },
    actions,
    metadata: {
      bots: metadata.bots || [],
      winner: metadata.winner ?? null,
      turnCount: metadata.turnCount ?? 0,
      timestamp: metadata.timestamp ?? new Date().toISOString(),
    },
  };
}

export function serializeReplay(replay) {
  const json = JSON.stringify(replay);
  return btoa(unescape(encodeURIComponent(json)));
}

export function deserializeReplay(encoded) {
  let json;
  try {
    json = decodeURIComponent(escape(atob(encoded)));
  } catch (err) {
    throw new Error(`Invalid replay data: could not decode — ${err.message}`, { cause: err });
  }

  return parseReplayJson(json);
}

// A trajectory is a replay with additional observation and reward labels.
export function parseReplayJson(json, kind = 'replay') {
  let replay;
  try {
    replay = JSON.parse(json);
  } catch (err) {
    throw new Error(`Invalid ${kind} data: malformed JSON — ${err.message}`, { cause: err });
  }
  if (!replay || typeof replay !== 'object') {
    throw new Error(`Invalid ${kind} data: not an object`);
  }
  if (!SUPPORTED_REPLAY_VERSIONS.includes(replay.version)) {
    const label = kind === 'trajectory' ? 'trajectory replay' : 'replay';
    throw new Error(`Unsupported ${label} version: ${JSON.stringify(replay.version)}`);
  }
  if (!replay.config || !Array.isArray(replay.actions) || !replay.metadata) {
    throw new Error(`Invalid ${kind} data: missing required fields`);
  }
  return replay;
}

export function replayToState(replay, actionIndex) {
  try {
    const initialState = createGame(replay.config);
    if (actionIndex <= 0) return initialState;

    return replayGame(initialState, replay.actions.slice(0, actionIndex));
  } catch (err) {
    throw new Error(`Replay failed at action ${actionIndex}: ${err.message}`, { cause: err });
  }
}

export function getReplayLength(replay) {
  return replay.actions.length;
}
