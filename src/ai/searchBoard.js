import { winProbability } from './diceOdds.js';
import { getPlayerCount } from './playerCount.js';

// Only ownership and dice change during a search. Keep adjacency in ascending
// area order so both searchers break ties in the same order as dense join[].
export function searchBoard(game) {
  const { adat, AREA_MAX } = game;
  const ids = [];
  const owner = new Array(AREA_MAX).fill(-1);
  const dice = new Array(AREA_MAX).fill(0);
  const neighbors = [];
  for (let i = 1; i < AREA_MAX; i++) {
    if (!adat[i] || adat[i].size === 0) continue;
    ids.push(i);
    owner[i] = adat[i].arm;
    dice[i] = adat[i].dice;
  }
  for (const id of ids) {
    const list = [];
    const join = adat[id].join;
    for (const other of ids) {
      if (join?.[other]) list.push(other);
    }
    neighbors[id] = list;
  }
  return {
    ids,
    neighbors,
    me: game.get_pn(),
    playerSlots: getPlayerCount(game),
    initial: { owner, dice },
  };
}

// A loss changes just the source stack. Share that position (and its
// evaluation) across all attacks from the same source at this search depth.
export function attacks({ ids, neighbors, me }, { owner, dice }) {
  const moves = [];
  for (const from of ids) {
    if (owner[from] !== me || dice[from] <= 1) continue;

    let loss;
    for (const to of neighbors[from]) {
      if (owner[to] === me) continue;
      if (!loss) {
        loss = { owner, dice: dice.slice() };
        loss.dice[from] = 1;
      }
      const win = { owner: owner.slice(), dice: loss.dice.slice() };
      win.owner[to] = me;
      win.dice[to] = dice[from] - 1;
      moves.push({ from, to, p: winProbability(dice[from], dice[to]), win, loss });
    }
  }
  return moves;
}

// Mark one connected group. The owner array and adjacency lists come from
// either a legacy search board or the arena's observation.
function markGroup(start, owner, neighbors, component, label, stack) {
  const player = owner[start];
  let size = 0;
  stack.push(start);
  component[start] = label;
  while (stack.length) {
    const id = stack.pop();
    size++;
    for (const next of neighbors[id]) {
      if (!component[next] && owner[next] === player) {
        component[next] = label;
        stack.push(next);
      }
    }
  }
  return size;
}

export function census({ ids, neighbors, playerSlots }, { owner, dice }) {
  const territories = new Array(playerSlots).fill(0);
  const diceByPlayer = new Array(playerSlots).fill(0);
  const largest = new Array(playerSlots).fill(0);
  const component = new Array(owner.length).fill(0);
  const sizes = [0];
  const stack = [];
  let totalDice = 0;
  for (const id of ids) {
    const player = owner[id];
    territories[player]++;
    diceByPlayer[player] += dice[id];
    totalDice += dice[id];
    if (component[id]) continue;
    const size = markGroup(id, owner, neighbors, component, sizes.length, stack);
    sizes.push(size);
    if (size > largest[player]) largest[player] = size;
  }
  return { territories, diceByPlayer, largest, totalDice, component, sizes };
}

// Both Strategist and the neural policies need the exact income changes for
// a capture. Cache by territory since multiple attackers can share a target.
export function captureIncome(board, stats = census(board, board.initial)) {
  const {
    ids,
    neighbors,
    me,
    initial: { owner },
  } = board;
  const { component, sizes, largest } = stats;
  const gains = [];
  const losses = [];
  const joined = [];
  const visited = new Array(owner.length);
  const stack = [];

  function incomeGain(id) {
    if (owner[id] === me) return 0;
    if (gains[id] !== undefined) return gains[id];
    let merged = 1;
    for (const next of neighbors[id]) {
      const group = component[next];
      if (owner[next] !== me || joined[group] === id) continue;
      joined[group] = id;
      merged += sizes[group];
    }
    return (gains[id] = Math.max(0, merged - largest[me]));
  }

  function incomeLoss(id) {
    if (losses[id] !== undefined) return losses[id];
    const player = owner[id];
    const before = largest[player];
    if (sizes[component[id]] < before) return 0;

    // Removing a bridge can split its group. Another group of equal size
    // can still keep the original income, so check all of this owner's land.
    visited.fill(0);
    visited[id] = 1;
    let after = 0;
    for (const start of ids) {
      if (owner[start] !== player || visited[start]) continue;
      after = Math.max(after, markGroup(start, owner, neighbors, visited, 1, stack));
      if (after === before) break;
    }
    return (losses[id] = before - after);
  }

  return { incomeGain, incomeLoss };
}

// Root-board posture uses dice share, strongest rival, and field size.
export function standing(me, { territories, diceByPlayer, totalDice }) {
  let rivals = 0;
  let bestDice = 0;
  let leader = -1;
  let bestTerritories = 0;
  for (let i = 0; i < territories.length; i++) {
    if (i === me || !territories[i]) continue;
    rivals++;
    if (diceByPlayer[i] > bestDice) {
      bestDice = diceByPlayer[i];
      leader = i;
    }
    bestTerritories = Math.max(bestTerritories, territories[i]);
  }
  const share = totalDice ? diceByPlayer[me] / totalDice : 0;
  return {
    share,
    rivals,
    leader,
    bestDice,
    winningDuel: rivals === 1 && diceByPlayer[me] > bestDice,
    leadsTerritories: territories[me] > bestTerritories,
  };
}
