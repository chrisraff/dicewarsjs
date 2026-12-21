// Lookahead scores each move using exact odds, both resulting positions and
// the best profitable follow-up on each branch. Re-search after every roll.
import { winProbability } from './diceOdds.js';
import { attacks, census, searchBoard, standing } from './searchBoard.js';

export { winProbability };

const EPSILON = 1e-9;

// Tuned on the multiplayer field with arena:sweep. In a crowd, the threat
// penalty and high base threshold discourage over-extension.
const TERRITORY_WEIGHT = 0.9;
const DICE_WEIGHT = 0.18;
const INCOME_WEIGHT = 1.55;
const COHESION_WEIGHT = 0.55;
const STOCK_WEIGHT = 0.05;
const BORDER_THREAT_WEIGHT = 4.5;
const LEADER_WEIGHT = 0.58;
const FIELD_WEIGHT = 0.08;
const DUEL_LEADER_WEIGHT = 1.05;
const ELIMINATION_BONUS = 5.5;
const LEADER_FOCUS_BONUS = 0.55;
const OFF_LEADER_PENALTY = 0.22;
const LOW_ODDS_FLOOR = 0.76;
const LOW_ODDS_PENALTY = 7;
const DOMINANCE_SHARE = 0.4;
const PRESS_CLOSE_PLAYERS = 3;
const CLOSEOUT_FLOOR = -2.5;
const BASE_THRESHOLD = 2.2;
const PRESS_THRESHOLD = -0.45;
const WEAK_THRESHOLD = 0.18;
const PRESS_DICE_SHARE = 0.38;
const WEAK_DICE_SHARE = 0.15;

function borderThreat({ ids, neighbors, me }, { owner, dice }) {
  let penalty = 0;
  for (const id of ids) {
    if (owner[id] !== me) continue;
    let survival = 1;
    for (const other of neighbors[id]) {
      if (owner[other] !== me && dice[other] > 1) {
        survival *= 1 - winProbability(dice[other], dice[id]);
      }
    }
    const threat = 1 - survival;
    if (threat > 0) penalty += threat * (0.65 + 0.12 * dice[id]);
  }
  return penalty;
}

function evaluate(board, position) {
  if (position.evaluation) return position.evaluation;
  const { me, playerSlots, stock } = board;
  const { territories, diceByPlayer, largest, totalDice } = census(board, position);
  let myPower = 0;
  let strongest = 0;
  let field = 0;
  let rivals = 0;
  let dominant = -1;
  for (let i = 0; i < playerSlots; i++) {
    if (!territories[i]) continue;
    if (dominant === -1 && diceByPlayer[i] > totalDice * DOMINANCE_SHARE) dominant = i;
    const power =
      TERRITORY_WEIGHT * territories[i] +
      DICE_WEIGHT * diceByPlayer[i] +
      INCOME_WEIGHT * largest[i] +
      COHESION_WEIGHT * (largest[i] / territories[i]) +
      STOCK_WEIGHT * stock[i];
    if (i === me) {
      myPower = power;
    } else {
      rivals++;
      strongest = Math.max(strongest, power);
      field += power;
    }
  }

  const leaderWeight = rivals === 1 ? DUEL_LEADER_WEIGHT : LEADER_WEIGHT;
  const score =
    rivals === 0
      ? 1000
      : myPower -
        leaderWeight * strongest -
        FIELD_WEIGHT * (field - strongest) -
        BORDER_THREAT_WEIGHT * borderThreat(board, position);
  position.evaluation = { score, territories, diceByPlayer, totalDice, dominant };
  return position.evaluation;
}

function posture(me, stats) {
  const { share, rivals, winningDuel, leadsTerritories } = standing(me, stats);
  let threshold = BASE_THRESHOLD;
  if (share > PRESS_DICE_SHARE || winningDuel) {
    threshold = PRESS_THRESHOLD;
  } else if (share < WEAK_DICE_SHARE && rivals > 1) {
    threshold = WEAK_THRESHOLD;
  }

  // Break max-stack stalemates (#115) without burning an underpowered
  // leader's last good stack (#132). The inclusive cutoff is narrow-field only.
  const pressToClose =
    rivals > 0 &&
    leadsTerritories &&
    (stats.diceByPlayer[me] > stats.totalDice * DOMINANCE_SHARE ||
      (rivals + 1 <= PRESS_CLOSE_PLAYERS && share >= DOMINANCE_SHARE));
  return { threshold, pressToClose };
}

function search(board, position, root) {
  if (position.search) return position.search;
  const current = evaluate(board, position);
  let bestMove = null;
  let bestScore = root ? -Infinity : 0; // A continuation can always stop.

  const gain = next => {
    const continuation = root ? search(board, next, false).bestScore : 0;
    return evaluate(board, next).score - current.score + continuation;
  };

  for (const { from, to, p, win, loss } of attacks(board, position)) {
    const defender = position.owner[to];
    let adjustment = current.territories[defender] === 1 ? ELIMINATION_BONUS * p : 0;
    if (current.dominant >= 0 && current.dominant !== board.me) {
      adjustment +=
        defender === current.dominant ? LEADER_FOCUS_BONUS * p : -OFF_LEADER_PENALTY * p;
    }
    const score =
      p * gain(win) +
      (1 - p) * gain(loss) +
      adjustment -
      Math.max(0, LOW_ODDS_FLOOR - p) * LOW_ODDS_PENALTY;
    // Ascending from/to order keeps the lowest edge when root scores tie.
    if (score > bestScore + (root ? EPSILON : 0)) {
      bestScore = score;
      bestMove = { from, to };
    }
  }
  position.search = { bestMove, bestScore };
  return position.search;
}

// Expose both the unfiltered search result and the decision after the EV gate.
export function evaluateLookaheadTurn(game) {
  const board = searchBoard(game);
  const { me: player, initial } = board;
  board.stock = Array.from({ length: board.playerSlots }, (_, i) => game.player?.[i]?.stock || 0);
  const stats = evaluate(board, initial);
  if (!stats.territories[player]) {
    return {
      player,
      bestMove: null,
      bestScore: -Infinity,
      threshold: BASE_THRESHOLD,
      pressToClose: false,
      chosenMove: null,
    };
  }

  const { bestMove, bestScore } = search(board, initial, true);
  const { threshold, pressToClose } = posture(player, stats);
  const chosenMove =
    bestScore > threshold || (pressToClose && bestScore > CLOSEOUT_FLOOR) ? bestMove : null;
  return { player, bestMove, bestScore, threshold, pressToClose, chosenMove };
}

export const ai_lookahead = game => {
  const { chosenMove } = evaluateLookaheadTurn(game);
  if (!chosenMove) return 0;

  game.area_from = chosenMove.from;
  game.area_to = chosenMove.to;
};
