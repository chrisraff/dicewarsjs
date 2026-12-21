import { GAME_PHASES, isValidAttack } from '../engine/index.js';
import { attackOdds } from './attackOdds.js';

import { friendlyGroups } from '../engine/TurnManager.js';
export { getLargestGroup } from '../engine/TurnManager.js';

/** Preview a legal attack without simulating a battle or consuming the game's RNG. */
export function getAttackPreview(gameState, from, to) {
  if (!gameState || gameState.phase === GAME_PHASES.GAME_OVER || !from || !to) return null;
  if (!isValidAttack(gameState, from, to)) return null;

  const { areas, config } = gameState;
  const { owner: attacker, dice: attackerDice } = areas[from];
  const { owner: defender, dice: defenderDice, neighborAreaIds } = areas[to];
  const handicap = config?.handicap;
  const probability = attackOdds(
    attackerDice,
    defenderDice,
    handicap?.playerId === attacker ? handicap.level : 0,
    handicap?.playerId === defender ? handicap.level : 0
  );

  let currentReinforcements = 0;
  let joinedSize = 1; // Capturing the target connects all friendly groups touching it.
  const links = [];
  const newLinks = [];
  for (const group of friendlyGroups(areas, attacker)) {
    currentReinforcements = Math.max(currentReinforcements, group.ids.length);
    const entry = group.ids.find(id => neighborAreaIds.includes(id));
    if (entry === undefined) continue;
    joinedSize += group.ids.length;
    links.push(...group.links);
    // The attack arrow already connects the source group to the target.
    if (!group.ids.includes(from)) newLinks.push([to, entry]);
  }

  return {
    from,
    to,
    attacker,
    defender,
    attackerDice,
    defenderDice,
    probability,
    currentReinforcements,
    projectedReinforcements: Math.max(currentReinforcements, joinedSize),
    links,
    newLinks,
  };
}

/** Reserve 0% and 100% for impossible and certain outcomes. */
export function formatWinChance(probability) {
  const percent = Math.round(probability * 100);
  if (percent === 0 && probability > 0) return '<1%';
  if (percent === 100 && probability < 1) return '>99%';
  return `${percent}%`;
}
