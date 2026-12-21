import { getPlayerCount, playerSlotCount } from '../../src/ai/playerCount.js';

const occupied = arm => ({ size: 1, arm });

// Adapters allocate the table up front. Bots must derive the same bounds
// even on partial views or tournament boards with owners above index seven.
it.each([
  [9, [null, occupied(2)], 9],
  [8, [null, occupied(9)], 10],
  [4, [null, occupied(0)], 8],
  [undefined, [null, occupied(0)], 8],
  [8, [null, { size: 0, arm: 99 }, undefined, occupied(10), null], 11],
  [9, undefined, 9],
])('sizes %s seats with board %j to %i slots', (seats, adat, expected) => {
  const AREA_MAX = adat?.length ?? 5;
  expect(playerSlotCount(seats, adat, AREA_MAX)).toBe(expected);
  expect(getPlayerCount({ player: seats && Array(seats), adat, AREA_MAX })).toBe(expected);
});
