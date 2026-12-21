import { createHexGrid } from '../../src/engine/HexGrid.js';
import { MAP_SIZE_PRESETS } from '../../src/utils/config.js';
import { buildGeometry, cellAt, computeMapLayout } from '../../src/renderer/boardGeometry.js';
import {
  BASE_WIDTH,
  BASE_HEIGHT,
  CELL_WIDTH,
  CELL_HEIGHT,
  MAP_TOP_MARGIN,
  HUD_BAR_HEIGHT,
} from '../../src/renderer/constants.js';

it.each(Object.entries(MAP_SIZE_PRESETS))(
  'centers the full %s grid including staggered rows without clipping',
  (size, { mapWidth: width, mapHeight: height }) => {
    const { scale, x, y } = computeMapLayout({ width, height });
    const rightGap = BASE_WIDTH - x - (width + 0.5) * CELL_WIDTH * scale;
    const bottomGap = BASE_HEIGHT - HUD_BAR_HEIGHT - y - height * CELL_HEIGHT * scale;
    expect(x).toBeGreaterThanOrEqual(-0.001);
    expect(y).toBeGreaterThanOrEqual(MAP_TOP_MARGIN);
    expect(rightGap).toBeCloseTo(x);
    expect(bottomGap).toBeCloseTo(y - MAP_TOP_MARGIN);
    expect(scale).toBeGreaterThan(0);
    if (size === 'large') expect(scale).toBeLessThan(1);
    else expect(scale).toBe(1);
  }
);

it('scales a tall grid down to the available height', () => {
  const { scale, y } = computeMapLayout({ width: 20, height: 50 });
  expect(scale * 50 * CELL_HEIGHT).toBeCloseTo(BASE_HEIGHT - MAP_TOP_MARGIN - HUD_BAR_HEIGHT);
  expect(y).toBeCloseTo(MAP_TOP_MARGIN);
});

const grid = createHexGrid(4, 4);
it.each([
  [[5]],
  [[1, 2]],
  [[5, 6, 9]],
  [[5, ...grid.adjacency[5]]], // The first cell has no exposed edge.
])('traces exactly the outside edges of %j and keeps hit testing in sync', cells => {
  const areas = [
    { id: 0, size: 0, cells: [] },
    { id: 1, size: cells.length, cells, centerCell: cells[0] },
    { id: 2, size: 1, cells: [0], centerCell: 0 },
  ];
  const { geometry, cellToArea } = buildGeometry({ areas, grid });
  const edges = cells.flatMap(cell => grid.adjacency[cell].filter(n => !cells.includes(n)));
  // Each rounded vertex contributes three coordinate pairs.
  expect(geometry[1].outline).toHaveLength(edges.length * 6);
  expect(geometry[2].outline).toHaveLength(6 * 6);
  expect(cellToArea[0]).toBe(2);
  expect(cellToArea[15]).toBe(0);
  const { x, y } = geometry[1].center;
  expect(cellToArea[cellAt(x, y, grid)]).toBe(1);
});
