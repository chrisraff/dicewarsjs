import { createHexGrid, getNeighbor } from '../../src/engine/HexGrid.js';

it('orders hex neighbors clockwise from upper right, shifting odd rows', () => {
  const { adjacency } = createHexGrid(4, 4);
  expect(adjacency[9]).toEqual([5, 10, 13, 12, 8, 4]);
  expect(adjacency[5]).toEqual([2, 6, 10, 9, 4, 1]);
  expect(adjacency[0]).toEqual([-1, 1, 4, -1, -1, -1]);
  expect(adjacency[15]).toEqual([-1, -1, -1, -1, 14, 11]);
  expect(createHexGrid(1, 1).adjacency[0]).toEqual([-1, -1, -1, -1, -1, -1]);
  expect(createHexGrid(3, 1).adjacency[1]).toEqual([-1, 2, -1, -1, 0, -1]);
});

it('each edge has an opposite edge, including along the borders', () => {
  const { adjacency } = createHexGrid(10, 7);
  adjacency.forEach((neighbors, cell) => {
    neighbors.forEach((neighbor, d) => {
      if (neighbor !== -1) expect(adjacency[neighbor][(d + 3) % 6]).toBe(cell);
    });
  });
});

it('rejects invalid directions and dimensions', () => {
  for (const d of [-1, 6, 2.5]) {
    expect(() => getNeighbor(4, 4, 5, d)).toThrow(/Invalid hex direction/);
  }
  for (const n of [-1, 0, 2.5]) {
    expect(() => createHexGrid(n, 4)).toThrow(RangeError);
    expect(() => createHexGrid(4, n)).toThrow(RangeError);
  }
});
