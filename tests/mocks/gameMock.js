import { createInitialState, createLegacyGameView } from '../../src/engine/index.js';

// Entries are in territory order beginning at id 1. Each path connects
// consecutive ids bidirectionally. The real adapter supplies counts and RNG.
export function createGameMock({ owners, dice, paths = [], currentPlayer = 1, stock = 0 }) {
  if (owners.length !== dice.length) throw new Error('Each territory needs an owner and dice');
  const areas = [-1, ...owners].map((owner, id) => ({
    id,
    owner,
    size: id === 0 ? 0 : 1,
    dice: id === 0 ? 0 : dice[id - 1],
    neighborAreaIds: [],
  }));
  for (const path of paths) {
    for (let i = 1; i < path.length; i++) {
      const from = path[i - 1];
      const to = path[i];
      areas[from].neighborAreaIds.push(to);
      areas[to].neighborAreaIds.push(from);
    }
  }
  const playerCount = Math.max(currentPlayer, ...owners) + 1;
  const turnOrder = Array.from({ length: playerCount }, (_, i) => i);
  const state = createInitialState({ playerCount }, { areas }, turnOrder, 42);
  const game = createLegacyGameView({ ...state, currentPlayerIndex: currentPlayer });
  game.player[currentPlayer].stock = stock;
  return game;
}

export function decision(game, bot) {
  const view = { ...game, area_from: 0, area_to: 0 };
  return bot(view) === 0 ? null : [view.area_from, view.area_to];
}
