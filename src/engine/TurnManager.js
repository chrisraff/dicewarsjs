import { STOCK_MAX, MAX_DICE } from './constants.js';

export function createTurnOrder(playerCount, rng) {
  const order = Array.from({ length: playerCount }, (_, i) => i);
  rng.shuffle(order);
  return order;
}

// Visit components in lowest-ID order. The preview uses the same groups as
// reinforcement income, plus a stable spanning tree for drawing connections.
export function friendlyGroups(areas, playerId, includeLinks = true) {
  const groups = [];
  const seen = new Uint8Array(areas.length);
  for (let root = 1; root < areas.length; root++) {
    if (seen[root] || !areas[root].size || areas[root].owner !== playerId) continue;
    seen[root] = 1;
    const ids = [root];
    const links = includeLinks ? [] : null;
    for (const id of ids) {
      for (const next of areas[id].neighborAreaIds) {
        if (seen[next] || !areas[next]?.size || areas[next].owner !== playerId) continue;
        seen[next] = 1;
        ids.push(next);
        links?.push([id, next]);
      }
    }
    groups.push({ ids, links });
  }
  return groups;
}

/** Ties go to the group with the lowest territory ID. */
export function getLargestGroup(areas, playerId, includeLinks = true) {
  let largest = { ids: [], links: [] };
  for (const group of friendlyGroups(areas, playerId, includeLinks)) {
    if (group.ids.length > largest.ids.length) largest = group;
  }
  return largest;
}

export function findLargestConnectedGroup(areas, playerId) {
  return getLargestGroup(areas, playerId, false).ids.length;
}

export function getActivePlayers(state) {
  return state.players.filter(p => !p.eliminated).map(p => p.id);
}

export function isGameOver(state) {
  const active = getActivePlayers(state);
  return { over: active.length <= 1, winner: active.length === 1 ? active[0] : null };
}

export function calculateReinforcements(state, playerId) {
  const player = state.players[playerId];
  if (player.eliminated || player.territoryCount === 0) return 0;
  return findLargestConnectedGroup(state.areas, playerId);
}

export function nextTurn(state) {
  const { turnOrder, players } = state;
  let { currentPlayerIndex, turnNumber } = state;
  for (let i = 0; i < turnOrder.length; i++) {
    currentPlayerIndex = (currentPlayerIndex + 1) % turnOrder.length;
    if (currentPlayerIndex === 0) turnNumber++;
    if (!players[turnOrder[currentPlayerIndex]].eliminated) {
      return { currentPlayerIndex, turnNumber };
    }
  }
  throw new Error('nextTurn: all players are eliminated');
}

// Each transition owns its mutable arrays, even on a turn with no dice to place.
export function cloneAreas(areas) {
  return areas.map(a => ({ ...a, neighborAreaIds: [...a.neighborAreaIds], cells: [...a.cells] }));
}

/** Supply the maintained largest group when ownership hasn't changed. */
export function distributeReinforcements(state, playerId, rng, precomputedReinforcements) {
  const income = precomputedReinforcements ?? calculateReinforcements(state, playerId);
  let stock = Math.min(state.players[playerId].stock + income, STOCK_MAX);
  const areas = cloneAreas(state.areas);
  const eligible = [];
  for (let i = 1; i < areas.length; i++) {
    const area = areas[i];
    if (area.size > 0 && area.owner === playerId && area.dice < MAX_DICE) eligible.push(area);
  }

  while (stock > 0 && eligible.length) {
    const index = rng.nextInt(0, eligible.length - 1);
    eligible[index].dice++;
    stock--;
    if (eligible[index].dice === MAX_DICE) eligible.splice(index, 1);
  }
  return { areas, playerStock: stock };
}
