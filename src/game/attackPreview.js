import { GAME_PHASES, getValidMoves } from '../engine/index.js';
import { attackOdds } from './attackOdds.js';

// Start at the lowest id in each component. A single spanning tree keeps the
// lines stable between the group view and previews, even when there are cycles.
function friendlyGroups(areas, playerId) {
  const remaining = new Set();
  for (let id = 1; id < areas.length; id++) {
    if (areas[id].size > 0 && areas[id].owner === playerId) remaining.add(id);
  }

  const groups = [];
  for (const root of remaining) {
    remaining.delete(root);
    const ids = [root];
    const links = [];
    for (const id of ids) {
      for (const next of areas[id].neighborAreaIds) {
        if (!remaining.delete(next)) continue;
        ids.push(next);
        links.push([id, next]);
      }
    }
    groups.push({ ids, links });
  }
  return groups;
}

/** Ties go to the group with the lowest territory id. */
export function getLargestGroup(areas, playerId) {
  let largest = { ids: [], links: [] };
  for (const group of friendlyGroups(areas, playerId)) {
    if (group.ids.length > largest.ids.length) largest = group;
  }
  return largest;
}

/** Preview a legal attack without simulating a battle or consuming the game's RNG. */
export function getAttackPreview(gameState, from, to) {
  if (!gameState || gameState.phase === GAME_PHASES.GAME_OVER || !from || !to) return null;
  if (!getValidMoves(gameState).some(move => move.from === from && move.to === to)) return null;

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
