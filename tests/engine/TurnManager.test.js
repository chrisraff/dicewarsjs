import {
  createTurnOrder,
  findLargestConnectedGroup,
  getActivePlayers,
  isGameOver,
  calculateReinforcements,
  nextTurn,
  distributeReinforcements,
} from '../../src/engine/TurnManager.js';
import { createInitialState, createRng, MAX_DICE, STOCK_MAX } from '../../src/engine/index.js';

// A triangle and an isolated friendly stack separated by a single enemy.
function board(dice = 3, stock = 0) {
  const areas = [[], [2, 3], [1, 3], [1, 2, 4], [3, 5], [4]].map((neighborAreaIds, id) => ({
    id,
    owner: id === 4 ? 1 : 0,
    size: id ? 1 : 0,
    neighborAreaIds,
    dice: id ? dice : 0,
    cells: [id],
  }));
  const state = createInitialState({ playerCount: 3 }, { areas }, [2, 1, 0], 42);
  state.players[0].stock = stock;
  state.players[2].eliminated = true;
  return state;
}

it('preserves seeded seat order and skips eliminated seats across the round boundary', () => {
  expect(createTurnOrder(7, createRng(42))).toEqual([3, 1, 0, 5, 6, 2, 4]);
  const state = board();
  expect(getActivePlayers(state)).toEqual([0, 1]);
  expect(isGameOver(state)).toEqual({ over: false, winner: null });
  expect(nextTurn({ ...state, currentPlayerIndex: 1 })).toEqual({
    currentPlayerIndex: 2,
    turnNumber: 0,
  });
  expect(nextTurn({ ...state, currentPlayerIndex: 2 })).toEqual({
    currentPlayerIndex: 1,
    turnNumber: 1,
  });
  state.players[1].eliminated = true;
  expect(isGameOver(state)).toEqual({ over: true, winner: 0 });
  state.players[0].eliminated = true;
  expect(isGameOver(state)).toEqual({ over: true, winner: null });
  expect(() => nextTurn(state)).toThrow(/eliminated/);
});

it('pays the largest connected component once, even with a cycle', () => {
  const state = board();
  expect(state.players.map(p => findLargestConnectedGroup(state.areas, p.id))).toEqual([3, 1, 0]);
  expect(state.players.map(p => calculateReinforcements(state, p.id))).toEqual([3, 1, 0]);
  state.areas[4].owner = 0;
  expect(calculateReinforcements(state, 0)).toBe(5);
});

it('spends income and stock only on eligible friendly stacks without touching the original board', () => {
  const state = board(MAX_DICE - 1, 2);
  const saved = structuredClone(state.areas);
  const { areas, playerStock } = distributeReinforcements(state, 0, createRng(42));
  expect(areas.slice(1).map(a => a.dice)).toEqual([8, 8, 8, 7, 8]);
  expect(playerStock).toBe(1);
  expect(state.areas).toEqual(saved);
  expect(areas[1].cells).not.toBe(state.areas[1].cells);
  expect(areas[1].neighborAreaIds).not.toBe(state.areas[1].neighborAreaIds);
});

it('caps reserves before placement and honors a precomputed zero', () => {
  const state = board(MAX_DICE, STOCK_MAX - 1);
  state.areas[1].dice--;
  const place = income => distributeReinforcements(state, 0, createRng(1), income);
  expect(place()).toEqual(place(3));
  expect(place().playerStock).toBe(STOCK_MAX - 1);
  expect(place(0).playerStock).toBe(STOCK_MAX - 2);
  expect(distributeReinforcements(state, 2, createRng(1))).toEqual({
    areas: state.areas,
    playerStock: 0,
  });
});
