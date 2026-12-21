// Tunable chance-node search. Both win and loss branches may attack again
// this turn. Re-search the real position after each roll.
import { attacks, census, searchBoard, standing } from './searchBoard.js';
import { winProbability } from './diceOdds.js';

export const DEFAULT_PARAMS = {
  searchDepth: 2,
  topK: 6, // Recurse into only the best K one-ply choices at an internal node.
  attackThreshold: null, // A numeric override fixes the EV bar in every posture.
  baseThreshold: 1.2,
  pressThreshold: -2.5,
  closeoutThreshold: -8,
  weakThreshold: 0.15,
  pressDiceShare: 0.38,
  weakDiceShare: 0.15,
  income: 1.1,
  territory: 1,
  dice: 0.5,
  threat: 2,
  rivalIncome: 0.5,
  activeRival: 2,
  lowOddsFloor: 0.78,
  lowOddsPenalty: 5,
};

// Freeze the root's threshold throughout the turn search. This values each
// branch under the same future stop rule (docs/ml-bot/DECISIONS.md D-10).
function postureThreshold(me, stats, params) {
  const { share, rivals, winningDuel, leadsTerritories } = standing(me, stats);
  const dominant = share > params.pressDiceShare;
  // A maxed frontier needs a lower bar than ordinary pressing (#115).
  if (leadsTerritories && (dominant || rivals <= 2)) return params.closeoutThreshold;
  if (dominant || winningDuel) return params.pressThreshold;
  if (share < params.weakDiceShare && rivals > 1) return params.weakThreshold;
  return params.baseThreshold;
}

// Penalize each exposed cell by the best chance any one enemy has of taking it.
function evaluate(board, position, stats = census(board, position)) {
  const { ids, neighbors, me, params } = board;
  const { owner, dice } = position;
  const { largest, territories, diceByPlayer } = stats;
  let vulnerability = 0;
  for (const id of ids) {
    if (owner[id] !== me) continue;
    let worst = 0;
    for (const other of neighbors[id]) {
      if (owner[other] !== me && dice[other] > 1) {
        worst = Math.max(worst, winProbability(dice[other], dice[id]));
      }
    }
    vulnerability += worst;
  }
  let bestRivalIncome = 0;
  let rivals = 0;
  for (let i = 0; i < territories.length; i++) {
    if (i === me || !territories[i]) continue;
    rivals++;
    bestRivalIncome = Math.max(bestRivalIncome, largest[i]);
  }
  return (
    params.income * largest[me] +
    params.territory * territories[me] +
    params.dice * diceByPlayer[me] -
    params.threat * vulnerability -
    params.rivalIncome * bestRivalIncome -
    params.activeRival * rivals
  );
}

const bestFirst = (a, b) => b.value - a.value || a.from - b.from || a.to - b.to;

function search(board, position, depth) {
  const { params, threshold } = board;
  const stop = { value: position.score };
  if (depth <= 0) return stop;

  let moves = attacks(board, position);
  if (!moves.length) return stop;

  for (const move of moves) {
    const { p, win, loss } = move;
    win.score = evaluate(board, win);
    loss.score ??= evaluate(board, loss);
    move.penalty =
      params.lowOddsPenalty > 0 ? Math.max(0, params.lowOddsFloor - p) * params.lowOddsPenalty : 0;
    move.value = p * win.score + (1 - p) * loss.score - move.penalty;
  }

  if (depth !== 1) {
    moves = moves.sort(bestFirst).slice(0, params.topK);
    for (const move of moves) {
      const { p, win, loss } = move;
      const winValue = search(board, win, depth - 1).value;
      loss.value ??= search(board, loss, depth - 1).value;
      move.value = p * winValue + (1 - p) * loss.value - move.penalty;
    }
  }

  const best = moves.sort(bestFirst)[0];
  return best.value > stop.value + threshold ? best : stop;
}

/** @param {Partial<typeof DEFAULT_PARAMS>} [params] - Arena tuning overrides. */
export function makeExpectimax(params = {}) {
  for (const [key, value] of Object.entries(params)) {
    if (!(key in DEFAULT_PARAMS)) {
      throw new Error(
        `makeExpectimax: unknown param "${key}" (expected one of: ${Object.keys(DEFAULT_PARAMS).join(', ')})`
      );
    }
    if (key === 'attackThreshold' && value === null) continue;
    if (!Number.isFinite(value)) {
      throw new Error(`makeExpectimax: param "${key}" must be a finite number (got ${value})`);
    }
  }
  const config = { ...DEFAULT_PARAMS, ...params };

  return game => {
    const board = searchBoard(game);
    const { me, initial } = board;
    const stats = census(board, initial);
    if (!stats.territories[me]) return 0;

    board.params = config;
    board.threshold = config.attackThreshold ?? postureThreshold(me, stats, config);
    initial.score = evaluate(board, initial, stats);
    const best = search(board, initial, config.searchDepth);
    if (!Number.isFinite(best.value)) {
      throw new Error(
        `makeExpectimax: non-finite search value (${best.value}) — degenerate config?`
      );
    }
    if (best.from === undefined) return 0;

    game.area_from = best.from;
    game.area_to = best.to;
  };
}

export const ai_expectimax = makeExpectimax();
