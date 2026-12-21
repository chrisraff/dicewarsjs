import { createGame } from '../engine/GameRunner.js';
import { applyAction, isValidAttack } from '../engine/StateManager.js';
import {
  ACTION_TYPES,
  GAME_PHASES,
  DEFAULT_MAX_TURNS,
  MAX_MOVES_PER_TURN,
  MAX_CONSECUTIVE_INVALID,
} from '../engine/constants.js';
import { createBotState } from './botState.js';
import { STOP, buildStep, createTrajectory } from './trajectoryExport.js';

export { DEFAULT_MAX_TURNS, MAX_MOVES_PER_TURN, MAX_CONSECUTIVE_INVALID };

/**
 * @typedef {{name: string, fn: Function}} MatchBotConfig
 * @typedef {Object} MatchBotStat
 * @property {string} name
 * @property {number} playerIndex
 * @property {number} finalTerritories
 * @property {number} finalDice
 * @property {number} placement - One-based
 * @property {number} attacksMade
 * @property {number} attacksWon
 * @property {number} turns - Denominator for the per-turn bot error rate
 * @property {number} errors
 * @property {number} invalidMoves
 * @property {number} maxMovesHit - Turns cut short by the move cap
 *
 * @typedef {Object} MatchResult
 * @property {number|null} winner
 * @property {string|null} winnerName
 * @property {number} turnCount
 * @property {number[]} placements - Seat IDs in finishing order
 * @property {MatchBotStat[]} botStats
 * @property {{seed: number, playerCount: number}} config
 * @property {import('../engine/types.js').GameState} finalState
 * @property {import('./trajectoryExport.js').TrajectoryRecord} [trajectory]
 */

function runBotTurn(state, { fn, name }, stats, actions, onStep) {
  const playerId = state.turnOrder[state.currentPlayerIndex];
  let consecutiveInvalid = 0;
  stats.turns++;

  let i;
  for (i = 0; i < MAX_MOVES_PER_TURN; i++) {
    const observation = createBotState(state, playerId);
    // Treat a throwing getter like a bot error. Read each field only once,
    // then validate and record exactly those values.
    let from, to;
    try {
      const move = fn(observation);
      if (move == null) break;
      if (typeof move === 'object') ({ from, to } = move);
    } catch {
      stats.errors++;
      break;
    }
    if (!isValidAttack(state, from, to)) {
      stats.invalidMoves++;
      if (++consecutiveInvalid >= MAX_CONSECUTIVE_INVALID) break;
      continue;
    }

    const before = state;
    const attack = { type: ACTION_TYPES.ATTACK, from, to };
    try {
      state = applyAction(state, attack);
    } catch (err) {
      console.error(`[Match] applyAction failed for "${name}":`, err.message);
      stats.errors++;
      break;
    }

    consecutiveInvalid = 0;
    stats.attacksMade++;
    if (state.areas[to].owner === playerId) stats.attacksWon++;
    actions?.push(attack);
    onStep?.(buildStep(before, attack, state, { observation }));
    if (state.phase === GAME_PHASES.GAME_OVER) return state;
  }

  // A forced end also emits one STOP. Self-play uses the counters to filter
  // such games, so a win on the final allowed move must return above (D-14).
  if (i === MAX_MOVES_PER_TURN) stats.maxMovesHit++;
  actions?.push(STOP);
  onStep?.(buildStep(state, STOP, state));
  return applyAction(state, STOP);
}

export function assertNoHandicap(options, caller) {
  if (options?.handicap != null) {
    throw new Error(
      `${caller}: the luck handicap is not supported on competitive surfaces — arena/tournament ratings must be unhandicapped`
    );
  }
}

export function validateField(config, caller) {
  assertNoHandicap(config, caller);
  const names = config.bots.map(bot => bot.name);
  if (new Set(names).size !== names.length) throw new Error('Bot names must be unique');
  return names;
}

/**
 * @param {Object} config
 * @param {MatchBotConfig[]} config.bots - One per seat, in seat order
 * @param {number} [config.seed]
 * @param {number} [config.maxTurns=DEFAULT_MAX_TURNS]
 * @param {Function} [config.onStart] - Receives the initial state
 * @param {Function} [config.onTurn] - Receives turn count, post-turn state, acting seat and attacks this turn, including on victory
 * @param {(step: import('./trajectoryExport.js').TrajectoryStep) => void} [config.onStep] - One observation per applied action
 * @param {boolean} [config.recordTrajectory] - Record actions and terminal labels independently of history
 * @param {boolean} [config.recordHistory] - Set false during training to skip per-move history copies
 * @returns {MatchResult}
 */
export function runMatch(config) {
  const {
    bots,
    seed,
    maxTurns = DEFAULT_MAX_TURNS,
    onStart,
    onTurn,
    onStep,
    recordTrajectory,
    recordHistory,
  } = config;
  const names = validateField(config, 'runMatch');

  let state = createGame({ seed, playerCount: bots.length, recordHistory });
  onStart?.(state);

  const actions = recordTrajectory ? [] : null;
  const stats = bots.map(() => ({
    attacksMade: 0,
    attacksWon: 0,
    turns: 0,
    errors: 0,
    invalidMoves: 0,
    maxMovesHit: 0,
  }));
  const eliminationOrder = [];
  let turnCount = 0;

  while (state.phase !== GAME_PHASES.GAME_OVER && turnCount < maxTurns) {
    const id = state.turnOrder[state.currentPlayerIndex];
    const before = state.players;
    // nextTurn skips eliminated seats. Never advance past one with an
    // unrecorded END_TURN, which would desynchronize a captured trajectory.
    if (before[id].eliminated) {
      if (actions || onStep)
        throw new Error(`[Match] reached eliminated player ${id} while recording`);
      state = applyAction(state, STOP);
      continue;
    }

    const beforeAttacks = stats[id].attacksMade;
    state = runBotTurn(state, bots[id], stats[id], actions, onStep);
    for (const player of state.players) {
      if (player.eliminated && !before[player.id].eliminated) eliminationOrder.push(player.id);
    }
    turnCount++;
    onTurn?.(turnCount, state, id, stats[id].attacksMade - beforeAttacks);
  }

  // A winner is the sole survivor. At the turn cap, rank survivors by land,
  // then dice, before the players eliminated last to first.
  const placements = state.players
    .filter(p => !p.eliminated)
    .sort((a, b) => b.territoryCount - a.territoryCount || b.diceCount - a.diceCount)
    .map(p => p.id);
  placements.push(...eliminationOrder.reverse());
  const botStats = names.map((name, playerIndex) => ({
    name,
    playerIndex,
    finalTerritories: state.players[playerIndex].territoryCount,
    finalDice: state.players[playerIndex].diceCount,
    placement: placements.indexOf(playerIndex) + 1,
    ...stats[playerIndex],
  }));
  const { winner } = state;
  const result = {
    winner,
    winnerName: winner !== null ? names[winner] : null,
    turnCount,
    placements,
    botStats,
    config: { seed: state.config.seed, playerCount: bots.length },
    finalState: state,
  };
  if (actions) {
    result.trajectory = createTrajectory(actions, state.config, {
      bots: names,
      winner,
      turnCount,
      placements,
    });
  }
  return result;
}
