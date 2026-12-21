import { HEX_DIRECTIONS } from './constants.js';

// Clockwise from upper right. Odd rows are shifted half a cell to the right.
const EVEN_X = [0, 1, 0, -1, -1, -1];
const ODD_X = [1, 1, 1, 0, -1, 0];
const DY = [-1, 0, 1, 1, 0, -1];

/** Return the adjacent cell index, or -1 at the edge of the map. */
export function getNeighbor(width, height, cellIndex, direction) {
  if (!Number.isInteger(direction) || direction < 0 || direction >= HEX_DIRECTIONS) {
    throw new RangeError(`Invalid hex direction: ${direction} (must be 0-5)`);
  }
  const row = Math.floor(cellIndex / width);
  const x = (cellIndex % width) + (row & 1 ? ODD_X : EVEN_X)[direction];
  const y = row + DY[direction];
  if (x < 0 || y < 0 || x >= width || y >= height) return -1;
  return y * width + x;
}

/** @returns {import('./types.js').HexGrid} */
export function createHexGrid(width, height) {
  if (!Number.isInteger(width) || width <= 0) {
    throw new RangeError(`createHexGrid: width must be a positive integer, got ${width}`);
  }
  if (!Number.isInteger(height) || height <= 0) {
    throw new RangeError(`createHexGrid: height must be a positive integer, got ${height}`);
  }
  const cellCount = width * height;
  const adjacency = new Array(cellCount);
  for (let i = 0; i < cellCount; i++) {
    const neighbors = new Array(HEX_DIRECTIONS);
    for (let d = 0; d < HEX_DIRECTIONS; d++) {
      neighbors[d] = getNeighbor(width, height, i, d);
    }
    adjacency[i] = neighbors;
  }
  return { width, height, cellCount, adjacency };
}
