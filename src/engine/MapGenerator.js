import { createHexGrid } from './HexGrid.js';
import {
  DEFAULT_XMAX,
  DEFAULT_YMAX,
  DEFAULT_AREA_MAX,
  DEFAULT_PLAYER_COUNT,
  DEFAULT_DICE_PER_AREA,
  MIN_TERRITORY_SIZE,
  MAX_DICE,
} from './constants.js';

/**
 * Generate a complete game map.
 *
 * @param {import('./types.js').GameConfig} config
 * @param {Object} rng - Seeded RNG instance
 * @returns {{ areas: import('./types.js').Area[], cells: number[], grid: import('./types.js').HexGrid }}
 */
export function generateMap(config, rng) {
  const width = config.mapWidth ?? DEFAULT_XMAX;
  const height = config.mapHeight ?? DEFAULT_YMAX;
  const maxAreas = config.maxAreas ?? DEFAULT_AREA_MAX;
  const playerCount = config.playerCount ?? DEFAULT_PLAYER_COUNT;
  const dicePerArea = config.dicePerArea ?? DEFAULT_DICE_PER_AREA;

  if (!Number.isInteger(playerCount) || playerCount < 1) {
    throw new RangeError(`generateMap: playerCount must be an integer >= 1, got ${playerCount}`);
  }
  if (!Number.isFinite(dicePerArea) || dicePerArea <= 0) {
    throw new RangeError(
      `generateMap: dicePerArea must be positive and finite, got ${dicePerArea}`
    );
  }
  if (!Number.isInteger(maxAreas) || maxAreas < 2) {
    throw new RangeError(`generateMap: maxAreas must be an integer >= 2, got ${maxAreas}`);
  }

  const grid = createHexGrid(width, height);
  const cells = new Array(grid.cellCount).fill(0);
  growTerritories(grid, cells, maxAreas, rng);
  fillSingleCellGaps(grid, cells);

  const areas = buildAreas(cells, maxAreas);
  const land = areas.filter(area => area.size > 0);
  if (land.length < playerCount) {
    throw new RangeError(
      `generateMap: only ${land.length} valid territories after pruning, but ${playerCount} players need territories. ` +
        'Try larger grid dimensions or fewer players.'
    );
  }

  for (const area of land) locateArea(grid, cells, area);
  distribute(land, playerCount, dicePerArea, rng);
  return { areas, cells, grid };
}

// Each cell has a unique priority. Searching only the frontier gives the same
// seeded choices as scanning the whole map after every step.
function growTerritories({ adjacency, cellCount }, cells, maxAreas, rng) {
  const priority = Array.from({ length: cellCount }, (_, i) => i);
  rng.shuffle(priority);
  const seeds = new Set([Math.floor(rng.nextFloat() * cellCount)]);

  function pick(frontier) {
    let best = -1;
    for (const cell of frontier) {
      if (best < 0 || priority[cell] < priority[best]) best = cell;
    }
    return best;
  }

  function expand(cell, frontier) {
    for (const n of adjacency[cell]) {
      if (n >= 0 && cells[n] === 0) frontier.add(n);
    }
  }

  for (let id = 1; id < maxAreas && seeds.size; id++) {
    const edge = new Set([pick(seeds)]);
    const target = Math.floor(8 * (1 + (rng.nextFloat() * 2 - 1) * 0.2));
    for (let size = 0; size < target && edge.size; size++) {
      const cell = pick(edge);
      cells[cell] = id;
      seeds.delete(cell);
      edge.delete(cell);
      expand(cell, edge);
    }

    // Absorb the last ring. Only its unclaimed neighbors can seed the next area.
    for (const cell of edge) {
      cells[cell] = id;
      seeds.delete(cell);
      expand(cell, seeds);
    }
  }
}

// Fill holes bounded entirely by a single territory.
function fillSingleCellGaps(grid, cells) {
  for (let i = 0; i < cells.length; i++) {
    if (cells[i]) continue;
    let owner = 0;
    for (const n of grid.adjacency[i]) {
      if (n < 0) continue;
      if (!cells[n] || (owner && owner !== cells[n])) {
        owner = 0;
        break;
      }
      owner = cells[n];
    }
    cells[i] = owner;
  }
}

function buildAreas(cells, maxAreas) {
  // Keep IDs stable across pruning. Area 0 represents water and has no cells.
  const areas = Array.from({ length: maxAreas }, (_, id) => ({
    id,
    size: 0,
    owner: -1,
    dice: 0,
    neighborAreaIds: [],
    centerCell: -1,
    cells: [],
  }));
  for (let i = 0; i < cells.length; i++) {
    if (cells[i]) areas[cells[i]].cells.push(i);
  }
  for (const area of areas) {
    if (area.cells.length < MIN_TERRITORY_SIZE) {
      for (const i of area.cells) cells[i] = 0;
      area.cells.length = 0;
    }
    area.size = area.cells.length;
  }
  return areas;
}

// Cell order breaks ties for the center and fixes the order of legal attacks.
function locateArea({ width, height, adjacency }, cells, area) {
  let left = width,
    right = -1,
    top = height,
    bottom = -1;
  for (const cell of area.cells) {
    const x = cell % width;
    const y = Math.floor(cell / width);
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  }
  const cx = Math.floor((left + right) / 2);
  const cy = Math.floor((top + bottom) / 2);
  let best = Infinity;
  const neighbors = new Set();
  for (const cell of area.cells) {
    let borderPenalty = 0;
    for (const n of adjacency[cell]) {
      if (n < 0 || cells[n] === area.id) continue;
      borderPenalty = 4;
      if (cells[n]) neighbors.add(cells[n]);
    }
    const distance =
      Math.abs(cx - (cell % width)) + Math.abs(cy - Math.floor(cell / width)) + borderPenalty;
    if (distance < best) {
      best = distance;
      area.centerCell = cell;
    }
  }
  area.neighborAreaIds = [...neighbors];
}

function distribute(land, playerCount, dicePerArea, rng) {
  // Shuffle ownership only. Dice placement samples each seat's areas in ID order.
  const shuffled = [...land];
  rng.shuffle(shuffled);
  for (let i = 0; i < shuffled.length; i++) shuffled[i].owner = i % playerCount;

  const eligible = Array.from({ length: playerCount }, () => []);
  for (const area of land) {
    area.dice = 1;
    eligible[area.owner].push(area);
  }
  const extra = land.length * (dicePerArea - 1);
  let unfilled = land.length;
  for (let i = 0; i < extra && unfilled; i++) {
    const choices = eligible[i % playerCount];
    if (!choices.length) continue;
    const index = rng.nextInt(0, choices.length - 1);
    choices[index].dice++;
    if (choices[index].dice === MAX_DICE) {
      choices.splice(index, 1);
      unfilled--;
    }
  }
}
