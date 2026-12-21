import { createRng } from './rng.js';
import { resolveBattle } from './BattleResolver.js';
import {
  nextTurn,
  isGameOver,
  findLargestConnectedGroup,
  cloneAreas,
  distributeReinforcements,
} from './TurnManager.js';
import { createHexGrid } from './HexGrid.js';
import { ACTION_TYPES, GAME_PHASES, DEFAULT_PLAYER_COUNT } from './constants.js';

/**
 * Create the initial game state from map data and turn order.
 *
 * @param {import('./types.js').GameConfig} config
 * @param {{ areas: import('./types.js').Area[], cells: number[], grid: import('./types.js').HexGrid }} mapData
 * @param {number[]} turnOrder
 * @param {number} rngState - Current RNG state (uint32) after map generation
 * @returns {import('./types.js').GameState}
 */
export function createInitialState(config, mapData, turnOrder, rngState) {
  const players = Array.from({ length: config.playerCount ?? DEFAULT_PLAYER_COUNT }, (_, id) => ({
    id,
    territoryCount: 0,
    diceCount: 0,
    largestGroup: findLargestConnectedGroup(mapData.areas, id),
    stock: 0,
    eliminated: false,
  }));
  countTerritories(players, mapData.areas);

  return Object.freeze({
    config,
    grid: mapData.grid,
    areas: mapData.areas,
    players,
    turnOrder,
    currentPlayerIndex: 0,
    turnNumber: 0,
    turnsTaken: 0,
    phase: GAME_PHASES.PLAYING,
    history: [],
    rngState,
    winner: null,
  });
}

function countTerritories(players, areas) {
  for (let i = 1; i < areas.length; i++) {
    const { owner, size, dice } = areas[i];
    if (size > 0 && players[owner]) {
      players[owner].territoryCount++;
      players[owner].diceCount += dice;
    }
  }
}

// Recount dice and territories in one pass. Only a capture can change
// connectivity, and only for the two owners of the captured territory.
function updatePlayers(state, areas, attacker, defender) {
  const players = state.players.map(p => ({ ...p, territoryCount: 0, diceCount: 0 }));
  countTerritories(players, areas);
  for (const p of players) {
    if (!p.territoryCount) {
      p.largestGroup = 0;
      p.eliminated = true;
    } else if (p.id === attacker || p.id === defender) {
      p.largestGroup = findLargestConnectedGroup(areas, p.id);
    }
  }
  return players;
}

// Self-play and replay reconstruction skip the growing history copy.
function appendHistory(state, entry) {
  if (state.config?.recordHistory === false) return state.history;
  return [...state.history, entry];
}

/**
 * Apply an action to the game state, returning a new state.
 *
 * @param {import('./types.js').GameState} state
 * @param {import('./types.js').Action} action
 * @returns {import('./types.js').GameState}
 */
export function applyAction(state, action) {
  if (state.phase === GAME_PHASES.GAME_OVER) {
    throw new Error('Cannot apply actions to a finished game');
  }
  switch (action.type) {
    case ACTION_TYPES.ATTACK:
      return applyAttack(state, action);
    case ACTION_TYPES.END_TURN:
      return applyEndTurn(state);
    default:
      throw new Error(`Unknown action type: ${action.type}`);
  }
}

// Single-move validation for bots, previews and the reducer. Only callers that
// need the whole move list (highlights, training observations) should build it.
function attackError(state, from, to) {
  if (!Number.isInteger(from)) return 'Invalid attacking territory';
  if (!Number.isInteger(to)) return 'Invalid defending territory';
  const source = state.areas[from];
  const target = state.areas[to];
  const player = state.turnOrder[state.currentPlayerIndex];
  if (from <= 0 || !source?.size) return `Invalid attacking territory: ${from}`;
  if (to <= 0 || !target?.size) return `Invalid defending territory: ${to}`;
  if (source.owner !== player) return `Territory ${from} not owned by current player ${player}`;
  if (target.owner === player) return `Cannot attack own territory ${to}`;
  if (source.dice <= 1) return `Territory ${from} needs > 1 dice to attack (has ${source.dice})`;
  if (!source.neighborAreaIds.includes(to)) return `Territory ${from} is not adjacent to ${to}`;
  return null;
}

export function isValidAttack(state, from, to) {
  return attackError(state, from, to) === null;
}

function applyAttack(state, action) {
  const { from, to } = action;
  const error = attackError(state, from, to);
  if (error) throw new Error(error);
  const areas = cloneAreas(state.areas);
  const fromArea = areas[from];
  const toArea = areas[to];
  const currentPlayer = fromArea.owner;

  const defender = toArea.owner;
  const handicap = state.config?.handicap;
  const rng = createRng(state.rngState);
  const battle = resolveBattle(fromArea.dice, toArea.dice, rng, {
    attackerAdvantage: handicap?.playerId === currentPlayer ? handicap.level : 0,
    defenderAdvantage: handicap?.playerId === defender ? handicap.level : 0,
  });
  if (battle.success) {
    toArea.owner = currentPlayer;
    toArea.dice = fromArea.dice - 1;
  }
  fromArea.dice = 1;

  const players = battle.success
    ? updatePlayers(state, areas, currentPlayer, defender)
    : updatePlayers(state, areas);
  const { over, winner } = isGameOver({ players });
  return Object.freeze({
    ...state,
    areas,
    players,
    phase: over ? GAME_PHASES.GAME_OVER : state.phase,
    winner: over ? winner : state.winner,
    rngState: rng.state(),
    history: appendHistory(state, { ...action, result: battle }),
  });
}

function applyEndTurn(state) {
  const id = state.turnOrder[state.currentPlayerIndex];
  const player = state.players[id];
  const rng = createRng(state.rngState);
  const { areas, playerStock } = distributeReinforcements(
    state,
    id,
    rng,
    player.territoryCount === 0 ? 0 : player.largestGroup
  );
  const players = updatePlayers(state, areas);
  players[id].stock = playerStock;

  return Object.freeze({
    ...state,
    areas,
    players,
    ...nextTurn({ ...state, players }),
    // turnsTaken counts individual turns. turnNumber counts full rounds.
    turnsTaken: state.turnsTaken + 1,
    rngState: rng.state(),
    history: appendHistory(state, { type: ACTION_TYPES.END_TURN }),
  });
}

/**
 * Get all valid attack moves for the current player.
 *
 * @param {import('./types.js').GameState} state
 * @returns {import('./types.js').Move[]}
 */
export function getValidMoves(state) {
  const currentPlayer = state.turnOrder[state.currentPlayerIndex];
  const { areas } = state;
  const moves = [];

  for (let i = 1; i < areas.length; i++) {
    const area = areas[i];
    if (area.size === 0 || area.owner !== currentPlayer || area.dice <= 1) continue;

    for (const adjId of area.neighborAreaIds) {
      if (
        adjId > 0 &&
        adjId < areas.length &&
        areas[adjId].size > 0 &&
        areas[adjId].owner !== currentPlayer
      ) {
        moves.push({
          from: i,
          to: adjId,
          attackerDice: area.dice,
          defenderDice: areas[adjId].dice,
        });
      }
    }
  }

  return moves;
}

/**
 * Serialize game state to a JSON-safe object.
 *
 * @param {import('./types.js').GameState} state
 * @returns {Object}
 */
export function serializeState(state) {
  return JSON.parse(
    JSON.stringify({
      config: state.config,
      grid: { width: state.grid.width, height: state.grid.height },
      areas: state.areas,
      players: state.players,
      turnOrder: state.turnOrder,
      currentPlayerIndex: state.currentPlayerIndex,
      turnNumber: state.turnNumber,
      turnsTaken: state.turnsTaken,
      phase: state.phase,
      history: state.history,
      rngState: state.rngState,
      winner: state.winner,
    })
  );
}

/**
 * Deserialize game state from a serialized object.
 * Reconstructs the hex grid from saved dimensions.
 *
 * @param {Object} data
 * @returns {import('./types.js').GameState}
 */
export function deserializeState(data) {
  if (!data || typeof data !== 'object') {
    throw new TypeError('deserializeState: data must be a non-null object');
  }
  const requiredFields = [
    'config',
    'grid',
    'areas',
    'players',
    'turnOrder',
    'currentPlayerIndex',
    'turnNumber',
    'phase',
    'rngState',
  ];
  for (const field of requiredFields) {
    if (!(field in data)) {
      throw new TypeError(`deserializeState: missing required field "${field}"`);
    }
  }
  if (!data.grid || typeof data.grid.width !== 'number' || typeof data.grid.height !== 'number') {
    throw new TypeError('deserializeState: data.grid must have numeric width and height');
  }

  const grid = createHexGrid(data.grid.width, data.grid.height);

  return Object.freeze({
    ...data,
    // Saves predating the per-player turn clock start it at zero.
    turnsTaken: data.turnsTaken ?? 0,
    grid,
  });
}
