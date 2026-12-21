import { deriveBotRandom } from '../engine/rng.js';

function gamePhase(active, total, round) {
  if (round <= 3 && active === total) return 'early';
  if (active <= 2 || active <= total / 2) return 'late';
  return 'mid';
}

// Rank the living seats from the actor in turn order. Eliminated seats
// have no next turn and stay at zero, distinguished by their own flag.
function computeTurnsUntilActs(players, turnOrder, actor) {
  if (!Array.isArray(turnOrder)) {
    throw new TypeError(
      `computeTurnsUntilActs: state.turnOrder must be an array, got ${typeof turnOrder}`
    );
  }
  const start = turnOrder.indexOf(actor);
  if (start === -1) {
    throw new Error(
      `computeTurnsUntilActs: playerId ${actor} is not in turnOrder [${turnOrder.join(', ')}]`
    );
  }
  const distance = new Array(players.length).fill(0);
  let active = 0;
  for (let i = 0; i < turnOrder.length; i++) {
    const id = turnOrder[(start + i) % turnOrder.length];
    if (!players[id].eliminated) distance[id] = active++;
  }
  return { distance, active };
}

/**
 * Give the bot a read-only snapshot of public information and its own
 * random stream. Board geometry, engine RNG state and history stay private.
 * @returns {import('./types.js').BotState}
 */
export function createBotState(state, playerId) {
  const { areas, players, turnNumber, turnsTaken, turnOrder } = state;
  const { distance, active } = computeTurnsUntilActs(players, turnOrder, playerId);
  const allAreas = [];
  const myAreas = [];
  for (let i = 1; i < areas.length; i++) {
    const area = areas[i];
    if (!area.size) continue;
    const neighbors = [];
    let isBorder = false;
    for (const id of area.neighborAreaIds) {
      if (id <= 0 || !areas[id]?.size) continue;
      neighbors.push(id);
      if (areas[id].owner !== area.owner) isBorder = true;
    }
    const view = Object.freeze({
      id: area.id,
      owner: area.owner,
      dice: area.dice,
      neighbors: Object.freeze(neighbors),
      isBorder,
    });
    allAreas.push(view);
    if (area.owner === playerId) myAreas.push(view);
  }

  const seats = players.map(p =>
    Object.freeze({
      id: p.id,
      territories: p.territoryCount,
      totalDice: p.diceCount,
      connectedTerritories: p.largestGroup,
      reinforcements: p.stock,
      eliminated: p.eliminated,
      turnsUntilActs: distance[p.id],
    })
  );
  return Object.freeze({
    myPlayer: playerId,
    turnNumber,
    turnsTaken,
    totalPlayers: players.length,
    activePlayers: active,
    gamePhase: gamePhase(active, players.length, turnNumber),
    myAreas: Object.freeze(myAreas),
    allAreas: Object.freeze(allAreas),
    players: Object.freeze(seats),
    random: deriveBotRandom(state.rngState, playerId),
  });
}
