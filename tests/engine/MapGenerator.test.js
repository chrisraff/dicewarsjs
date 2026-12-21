import { generateMap, createRng, MAX_DICE, MIN_TERRITORY_SIZE } from '../../src/engine/index.js';
import { MAP_SIZE_PRESETS } from '../../src/utils/config.js';

it('preserves seeded area IDs, neighbor order and dice placement for existing replays', () => {
  const rng = createRng(42);
  const map = generateMap({}, rng);
  expect(map.areas[1]).toMatchObject({
    size: 22,
    owner: 1,
    dice: 1,
    neighborAreaIds: [2, 28, 3, 27],
    centerCell: 35,
  });
  expect(map.areas).toEqual(generateMap({}, createRng(42)).areas);
  expect(map.cells).not.toEqual(generateMap({}, createRng(43)).cells);
});

it.each([...Object.values(MAP_SIZE_PRESETS), { mapWidth: 10, mapHeight: 10, maxAreas: 10 }])(
  'builds a playable $mapWidth × $mapHeight board',
  config => {
    const { mapWidth, mapHeight, maxAreas } = config;
    const { areas, cells, grid } = generateMap({ ...config, playerCount: 3 }, createRng(55));
    expect(grid).toMatchObject({ width: mapWidth, height: mapHeight, cellCount: cells.length });
    expect(areas).toHaveLength(maxAreas);
    expect(areas[0]).toMatchObject({ size: 0, owner: -1, cells: [] });

    const land = areas.filter(a => a.size);
    const counts = [0, 0, 0];
    for (const a of land) {
      expect(a.size).toBeGreaterThanOrEqual(MIN_TERRITORY_SIZE);
      expect(a.cells).toHaveLength(a.size);
      expect(a.cells).toContain(a.centerCell);
      expect(a.cells.every(i => cells[i] === a.id)).toBe(true);
      expect(a.neighborAreaIds).not.toContain(a.id);
      for (const id of a.neighborAreaIds) expect(areas[id].neighborAreaIds).toContain(a.id);
      expect(a.dice).toBeGreaterThanOrEqual(1);
      expect(a.dice).toBeLessThanOrEqual(MAX_DICE);
      counts[a.owner]++;
    }
    expect(counts.reduce((sum, n) => sum + n)).toBe(land.length);
    expect(Math.min(...counts)).toBeGreaterThan(0);
    expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1);
    expect(land.reduce((sum, a) => sum + a.dice, 0)).toBe(land.length * 3);
  }
);

it('skips full stacks without allocating a ninth die', () => {
  const { areas } = generateMap({ dicePerArea: 1e6 }, createRng(12));
  expect(areas.filter(a => a.size).every(a => a.dice === MAX_DICE)).toBe(true);
});

it.each([
  { playerCount: 0 },
  { mapWidth: 0 },
  { mapHeight: 0 },
  { maxAreas: 1 },
  { maxAreas: 2 },
  { maxAreas: 10.5 },
  { playerCount: 2.5 },
  { dicePerArea: Infinity },
])('rejects invalid or unplayable maps %o', config =>
  expect(() => generateMap(config, createRng(1))).toThrow(RangeError)
);
