import { MAX_DICE } from '../engine/constants.js';

// The engine and arena both supply a fresh player census with each decision.
function strategyFor(player, me, borders) {
  const ranks = [];
  let totalDice = 0;
  let territories = 0;
  let bestRival = 0;
  for (let i = 0; i < player.length; i++) {
    const { area_c, dice_c } = player[i];
    if (!area_c) continue;
    ranks.push(i);
    totalDice += dice_c;
    territories += area_c;
    if (i !== me) bestRival = Math.max(bestRival, area_c);
  }
  ranks.sort((a, b) => player[b].dice_c - player[a].dice_c);
  const rank = ranks.indexOf(me);
  const mine = player[me];
  const active = ranks.length;

  let aggression;
  let risk;
  let expansion = 0.5;
  let target = -1;
  let chokePoints = false;

  // Phase cutoffs are 60% and 90% of the original 30-territory board.
  if (active > 5 || territories < 18) {
    const behind = rank > 2 && active > 4;
    aggression = behind ? 0.8 : 0.7;
    risk = behind ? 0.7 : 0.6;
    expansion = 0.8;
  } else if (active > 3 || territories < 27) {
    chokePoints = true;
    if (rank === 0) {
      aggression = 0.4;
      risk = 0.3;
      expansion = 0.4;
    } else if (rank === active - 1) {
      aggression = 0.8;
      risk = 0.7;
    } else {
      aggression = 0.7;
      risk = 0.6;
      target = ranks[rank - 1];
    }
  } else if (active <= 2) {
    aggression = 0.95;
    risk = 0.9;
    expansion = 0.85;
    target = ranks[rank === 0 ? 1 : 0];
  } else if (rank <= 1) {
    aggression = 0.8;
    risk = rank === 0 ? 0.5 : 0.7;
    expansion = rank === 0 ? 0.6 : 0.5;
    target = ranks[1 - rank];
  } else {
    aggression = 0.9;
    risk = 0.8;
  }

  if (player[ranks[0]].dice_c > totalDice * 0.35) {
    if (rank === 0) {
      aggression = Math.max(0.3, aggression - 0.2);
      risk = Math.max(0.3, risk - 0.2);
    } else {
      aggression = Math.min(0.8, aggression + 0.1);
    }
  }
  if (mine.area_tc / mine.area_c < 0.7) expansion = Math.max(0.2, expansion - 0.3);
  if (borders / mine.area_c > 0.7) aggression = Math.max(0.3, aggression - 0.1);
  if (mine.stock > 4) risk = Math.min(0.8, risk + 0.1);

  // A clear leader in a narrow field must still attack 8v8 to avoid stalemates (#115).
  const press = active <= 3 && (mine.area_c > bestRival || mine.dice_c / totalDice > 0.35);
  const attackTies = active <= 2 || press || aggression > 0.7;
  return { aggression, expansion, risk, target, chokePoints, attackTies };
}

// For each possible capture, count which borders would close and which dice
// would stop threatening us. A newly acquired border adds its own exposure.
function analyze({ adat, AREA_MAX }, me) {
  const areas = Array.from({ length: AREA_MAX }, () => ({
    friendly: 0,
    support: 0,
    enemies: 0,
    closedBorders: 0,
    removedThreat: 0,
    remainingThreat: 0,
  }));
  let borders = 0;
  let threat = 0;
  for (let i = 1; i < AREA_MAX; i++) {
    const area = adat[i];
    if (!area.size) continue;
    const info = areas[i];
    let lastEnemy;
    for (let j = 1; j < AREA_MAX; j++) {
      if (!area.join[j] || !adat[j].size || i === j) continue;
      const { arm, dice } = adat[j];
      if (arm === area.arm) {
        info.friendly++;
        info.support = Math.max(info.support, dice);
      } else {
        info.enemies++;
        lastEnemy = j;
      }
      if (arm === me) continue;
      if (area.arm === me) {
        threat += dice;
        areas[j].removedThreat += dice;
      } else {
        info.remainingThreat += dice;
      }
    }
    if (area.arm === me && info.enemies) {
      borders++;
      if (info.enemies === 1) areas[lastEnemy].closedBorders++;
    }
  }
  return { areas, borders, threat };
}

function isChokePoint({ adat, AREA_MAX }, to) {
  const owners = new Set();
  for (let i = 1; i < AREA_MAX; i++) {
    if (adat[to].join[i] && adat[i].size) owners.add(adat[i].arm);
  }
  return owners.size >= 3;
}

export const ai_adaptive = game => {
  const { player, adat, AREA_MAX } = game;
  const me = game.get_pn();
  const { areas, borders, threat } = analyze(game, me);
  if (!borders) return 0;
  const { aggression, expansion, risk, target, chokePoints, attackTies } = strategyFor(
    player,
    me,
    borders
  );
  const moves = [];
  for (let from = 1; from < AREA_MAX; from++) {
    const source = adat[from];
    if (!source.size || source.arm !== me || source.dice <= 1) continue;
    const exposure = (areas[from].enemies / 6) * 0.3;
    for (let to = 1; to < AREA_MAX; to++) {
      if (!source.join[to] || !adat[to].size || adat[to].arm === me) continue;
      const { arm, dice } = adat[to];
      const advantage = source.dice - dice;
      if (advantage <= 0 && !(source.dice === MAX_DICE && attackTies)) continue;

      const dest = areas[to];
      const danger = Math.min(
        1,
        (dice / source.dice) * 0.5 +
          exposure +
          (dest.support >= source.dice ? 0.3 : 0) +
          (areas[from].friendly === 1 ? 0.2 : 0)
      );
      if (danger > 0.7 && risk < 0.4) continue;

      const reduction = (dest.closedBorders + (dest.remainingThreat ? 0 : 1)) / borders;
      const safer = Math.max(0, (dest.removedThreat - dest.remainingThreat) / threat);
      const strategic =
        (expansion > 0.5 ? dest.enemies * 0.2 * expansion : reduction * 0.3 * (1 - expansion)) +
        (aggression > 0.5 ? dice * 0.1 * aggression : safer * 0.2 * (1 - aggression));
      const score =
        advantage * 2 +
        strategic * 3 +
        (arm === target ? 4 : 0) +
        (chokePoints && isChokePoint(game, to) ? 3 : 0) -
        danger * (1 - risk) * 5;
      moves.push({ from, to, score });
    }
  }

  if (!moves.length) return 0;
  moves.sort((a, b) => b.score - a.score);
  const top = Math.ceil(moves.length * risk * 0.5);
  const move = game.random() < risk * 0.3 ? moves[Math.floor(game.random() * top)] : moves[0];
  game.area_from = move.from;
  game.area_to = move.to;
};
