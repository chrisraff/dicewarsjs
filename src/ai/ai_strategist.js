// Strategist weighs connectivity gains, elimination, recapture risk and
// the cost of exposing the source, in dice-equivalent units.
import { MAX_DICE, winProbability } from './diceOdds.js';
import { captureIncome, census, searchBoard, standing } from './searchBoard.js';

export { winProbability };

const TERRITORY_VALUE = 1;
const INCOME_WEIGHT = 1.1;
const DESTROY_WEIGHT = 0.25;
const LOSS_WEIGHT = 0.5;
const HOLD_DISCOUNT = 0.6;
const EXPOSURE_WEIGHT = 0.35;
const ELIMINATION_BONUS = 3;
const GANG_UP_BONUS = 0.6;
const OFF_TARGET_PENALTY = 0.15;
const DOMINANCE_SHARE = 0.4;
const BASE_THRESHOLD = 0.05;
const PRESS_THRESHOLD = -0.6;

const ENDGAME_PLAYERS = 3;
const REFILL_EFFICIENCY = 0.85;
const DISRUPT_MIN_BANK = MAX_DICE;
const DISRUPT_MIN_P = 0.4;
const DISRUPT_BONUS = 0.6;
const DISRUPT_THRESHOLD = -0.8;

export const ai_strategist = game => {
  const board = searchBoard(game);
  const { ids, initial, neighbors, me } = board;
  const { owner, dice } = initial;
  const stats = census(board, initial);
  const { territories, diceByPlayer, totalDice, largest } = stats;
  if (!territories[me]) return 0;

  const { incomeGain, incomeLoss } = captureIncome(board, stats);

  const captureThreat = (id, defense, captured) => {
    let survive = 1;
    for (const other of neighbors[id]) {
      if (other === captured || owner[other] === me || dice[other] <= 1) continue;
      survive *= 1 - winProbability(dice[other], defense);
    }
    return 1 - survive;
  };

  const { share, rivals, leader, bestDice, winningDuel } = standing(me, stats);
  const dominant = diceByPlayer.findIndex(count => count > totalDice * DOMINANCE_SHARE);
  let threshold = BASE_THRESHOLD;
  if (share > 0.38 || winningDuel) threshold = PRESS_THRESHOLD;
  else if (share < 0.15 && rivals > 1) threshold += 0.15;

  // The bank and income refill exposed stacks before any rival acts.
  // Discount refundable losses in the endgame and for a runaway leader (#115).
  const bank = game.player[me]?.stock || 0;
  const refillPool = bank + largest[me];
  const vacancy = MAX_DICE * territories[me] - diceByPlayer[me];
  const endgame = rivals + 1 <= ENDGAME_PLAYERS;
  const allowRefill = endgame || (diceByPlayer[me] > bestDice && share >= DOMINANCE_SHARE);
  const disrupt = endgame && bestDice > diceByPlayer[me] && bank >= DISRUPT_MIN_BANK;

  let best;
  let bestDisruption;
  for (const from of ids) {
    const a = dice[from];
    if (owner[from] !== me || a <= 1) continue;

    const refund =
      allowRefill && refillPool > 0
        ? REFILL_EFFICIENCY * Math.min(1, refillPool / Math.max(1, vacancy + (a - 1)))
        : 0;
    const held = Math.min(MAX_DICE, Math.round(a - 1 + refund * (MAX_DICE - (a - 1))));

    for (const to of neighbors[from]) {
      const defender = owner[to];
      if (defender === me) continue;
      const p = winProbability(a, dice[to]);
      let gains =
        TERRITORY_VALUE +
        INCOME_WEIGHT * (incomeGain(to) + incomeLoss(to)) +
        DESTROY_WEIGHT * dice[to];
      if (territories[defender] === 1) gains += ELIMINATION_BONUS;
      if (dominant >= 0 && dominant !== me) {
        gains += defender === dominant ? GANG_UP_BONUS : -OFF_TARGET_PENALTY;
      }
      if (disrupt && defender === leader) gains += DISRUPT_BONUS;

      const stake = EXPOSURE_WEIGHT + INCOME_WEIGHT * 0.5 * incomeLoss(from);
      const recapture = captureThreat(to, held, from);
      const exposureWin = captureThreat(from, 1, to) * (1 - refund);
      const exposureLoss = captureThreat(from, 1) * (1 - refund);
      const winValue = gains * (1 - HOLD_DISCOUNT * recapture) - stake * exposureWin;
      const lossCost = LOSS_WEIGHT * (a - 1) * (1 - refund) + stake * exposureLoss;
      const score = p * winValue - (1 - p) * lossCost;

      if (!best || score > best.score) best = { from, to, score };
      if (
        disrupt &&
        defender === leader &&
        p >= DISRUPT_MIN_P &&
        (!bestDisruption || score > bestDisruption.score)
      ) {
        bestDisruption = { from, to, score };
      }
    }
  }

  // Trailing with a reserve, take a near-even swing at the leader if stuck.
  const move =
    best?.score > threshold
      ? best
      : bestDisruption?.score > DISRUPT_THRESHOLD
        ? bestDisruption
        : null;
  if (!move) return 0;
  game.area_from = move.from;
  game.area_to = move.to;
};
