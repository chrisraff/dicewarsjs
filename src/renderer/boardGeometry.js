import {
  BASE_WIDTH,
  BASE_HEIGHT,
  HUD_BAR_HEIGHT,
  MAP_TOP_MARGIN,
  CELL_HEIGHT,
  CELL_WIDTH,
  HEX_INSET,
  HEX_VERTEX_X,
  HEX_VERTEX_Y,
} from './constants.js';

// Center the full grid on the square backdrop. The odd rows add half a cell.
export function computeMapLayout({ width, height }) {
  const mapWidth = width * CELL_WIDTH;
  const mapHeight = height * CELL_HEIGHT;
  const available = BASE_HEIGHT - MAP_TOP_MARGIN - HUD_BAR_HEIGHT;
  const scale = Math.min(1, BASE_WIDTH / (mapWidth + CELL_WIDTH / 2), available / mapHeight);
  return {
    scale,
    x: (BASE_WIDTH - mapWidth * scale) / 2 - (CELL_WIDTH / 4) * scale,
    y: MAP_TOP_MARGIN + (available - mapHeight * scale) / 2,
  };
}

// Walk the perimeter clockwise. A shared edge takes the walk to the
// neighboring cell, turning back two directions to follow its boundary.
function borderVertices({ id, cells }, adjacency, owners, { x, y }) {
  const vertices = [];
  for (const start of cells) {
    const first = adjacency[start].findIndex(n => owners[n] !== id);
    if (first < 0) continue;
    let cell = start;
    let dir = first;
    do {
      vertices.push({ x: x[cell] + HEX_VERTEX_X[dir], y: y[cell] + HEX_VERTEX_Y[dir] });
      dir = (dir + 1) % 6;
      const neighbor = adjacency[cell][dir];
      if (owners[neighbor] === id) {
        cell = neighbor;
        dir = (dir + 4) % 6;
      }
    } while ((cell !== start || dir !== first) && vertices.length < 200);
    break;
  }
  return vertices;
}

/** Build the shared hit map, land contours and piece anchors once per board. */
export function buildGeometry({ grid, areas }) {
  const { width, cellCount, adjacency } = grid;
  const cellToArea = new Int32Array(cellCount);
  const positions = { x: new Float64Array(cellCount), y: new Float64Array(cellCount) };
  for (const area of areas) {
    for (const cell of area.cells) {
      const row = Math.floor(cell / width);
      positions.x[cell] = ((cell % width) + (row % 2) / 2) * CELL_WIDTH;
      positions.y[cell] = row * CELL_HEIGHT;
      cellToArea[cell] = area.id;
    }
  }
  const geometry = new Array(areas.length);
  for (const area of areas) {
    if (!area.size) continue;
    const vertices = borderVertices(area, adjacency, cellToArea, positions);
    geometry[area.id] = territoryGeometry(area, vertices, positions);
  }
  return { cellToArea, geometry };
}

function territoryGeometry(area, vertices, positions) {
  const outline = [];
  for (let i = 0; i < vertices.length; i++) {
    const v = vertices[i];
    const prev = vertices[(i + vertices.length - 1) % vertices.length];
    const next = vertices[(i + 1) % vertices.length];
    // Start, midpoint and end of a quadratic curve around this vertex.
    const ax = (prev.x - v.x) * 0.3;
    const ay = (prev.y - v.y) * 0.3;
    const bx = (next.x - v.x) * 0.3;
    const by = (next.y - v.y) * 0.3;
    outline.push(v.x + ax, v.y + ay, v.x + (ax + bx) / 4, v.y + (ay + by) / 4, v.x + bx, v.y + by);
  }
  return { outline, size: area.size, ...pieceCenters(area, vertices, positions) };
}

// A single die wants a roomy interior cell. For two columns, start the
// search near the middle of the land, pulled toward its safer interior.
function pieceCenters({ cells, centerCell }, vertices, positions) {
  const cx = cell => positions.x[cell] + CELL_WIDTH / 2;
  const cy = cell => positions.y[cell] + CELL_HEIGHT / 2;
  const meanX = cells.reduce((sum, cell) => sum + cx(cell), 0) / cells.length;
  const meanY = cells.reduce((sum, cell) => sum + cy(cell), 0) / cells.length;
  let best = -Infinity;
  let chosen = centerCell;
  for (const cell of cells) {
    const x = cx(cell);
    const y = cy(cell);
    let clearance = Infinity;
    for (const vertex of vertices) {
      clearance = Math.min(clearance, (vertex.x - x) ** 2 + (vertex.y - y) ** 2);
    }
    const score =
      Math.sqrt(clearance) -
      0.32 * Math.hypot(x - meanX, y - meanY) -
      0.17 * Math.hypot(x - cx(centerCell), y - cy(centerCell));
    if (score > best) {
      best = score;
      chosen = cell;
    }
  }
  const center = { x: cx(chosen), y: cy(chosen) };
  return {
    center,
    stackCenter: {
      x: 0.5 * meanX + 0.25 * (center.x + cx(centerCell)),
      y: 0.5 * meanY + 0.25 * (center.y + cy(centerCell)),
    },
  };
}

/** Reserve space for both views so a count or style change never moves the map. */
export function boardBounds(geometry) {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const land of geometry) {
    if (!land) continue;
    const { outline, center } = land;
    for (let i = 0; i < outline.length; i += 2) {
      left = Math.min(left, outline[i] - 5);
      right = Math.max(right, outline[i] + 5);
      top = Math.min(top, outline[i + 1] - 5);
      bottom = Math.max(bottom, outline[i + 1] + 12);
    }
    // A numbered die can span 60 × 54 map units. Leave extra room above
    // for a full stack to grow upward from its fixed base.
    left = Math.min(left, center.x - 30);
    right = Math.max(right, center.x + 30);
    top = Math.min(top, center.y - 54);
    bottom = Math.max(bottom, center.y + 27);
  }
  return { left, top, width: right - left, height: bottom - top };
}

/**
 * Fit the map in its CSS grid cell. Allow a little extra height on portrait
 * screens and width on landscape screens. Pieces and arrows stay undistorted.
 * The nested map transform always stays in place and this fit compensates for
 * it. Where no slot is set (bot hubs, game over) it is the whole layout.
 */
export function fitBoard(viewport, bounds, map) {
  const sx = Math.max(1, viewport.width) / bounds.width;
  const sy = Math.max(1, viewport.height) / bounds.height;
  const scaleX = Math.min(sx, sy * 1.32);
  const scaleY = Math.min(sy, sx * 1.4);
  const x = viewport.left + (viewport.width - bounds.width * scaleX) / 2;
  const y = viewport.top + (viewport.height - bounds.height * scaleY) / 2;
  return {
    scaleX: scaleX / map.scale.x,
    scaleY: scaleY / map.scale.y,
    x: x - scaleX * (bounds.left + map.x / map.scale.x),
    y: y - scaleY * (bounds.top + map.y / map.scale.y),
  };
}

/** Exact point-in-hex test, including water just beyond the outside cells. */
export function cellAt(x, y, grid) {
  const row = Math.floor(y / CELL_HEIGHT);
  for (let r = Math.max(0, row - 1); r <= Math.min(row + 1, grid.height - 1); r++) {
    const localX = x - ((r % 2) * CELL_WIDTH) / 2;
    const col = Math.floor(localX / CELL_WIDTH);
    if (col < 0 || col >= grid.width) continue;
    const dx = Math.abs(localX - (col + 0.5) * CELL_WIDTH);
    const dy = Math.abs(y - (r + 0.5) * CELL_HEIGHT);
    // The top/bottom vertex is 3 units outside the cell. At a side it's 3 inside.
    if (dy <= CELL_HEIGHT / 2 + HEX_INSET - (4 * HEX_INSET * dx) / CELL_WIDTH)
      return r * grid.width + col;
  }
  return -1;
}
