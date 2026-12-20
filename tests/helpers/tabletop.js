import { applyAction, createGame } from '../../src/engine/index.js';
import { MAP_SIZE_PRESETS } from '../../src/utils/config.js';

// Two rounds into this game, three attacks from the same stack connect
// different groups. The safest attack earns the fewest reinforcements.
export function crossroads() {
  let state = createGame({ ...MAP_SIZE_PRESETS.small, playerCount: 4, seed: 1101 });
  const moves = [
    [6, 7],
    [17, 5],
    [16, 9],
    [3, 16],
    [4, 3],
    [19, 18],
    [9, 4],
    [16, 9],
  ];
  for (const [from, to] of moves) {
    state = applyAction(state, { type: 'ATTACK', from, to });
    state = applyAction(state, { type: 'END_TURN' });
  }
  return state;
}
