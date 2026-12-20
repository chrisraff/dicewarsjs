/**
 * Plan a board of full eight-die stacks once, independent of count or owner.
 * Work in the classic board's units (one die spans about a hex). The map
 * itself can stretch, so project the land into those units before fitting.
 */
export const DIE_WIDTH = 27.85;
export const RISE = 14;
export const COLUMN_LIMIT = 4;
export const SHADOW = { x: 0.107, y: 0.45, rx: 0.58, ry: 0.197 };
export const MIN_STACK_WIDTH = 14; // Seven visible CSS pixels per additional die.
export const SINGLE_WIDTH = 36;
export const SINGLE_HEIGHT = 37;
// Round the projected height up slightly to allow for antialiasing.
const COLUMN_HEIGHT = 1.13 * DIE_WIDTH + RISE * (COLUMN_LIMIT - 1);
const MIN_GAP = 2.2;
const PREFERRED_GAP = 9;

// Left and up from the front die. Prefer the classic spacing. A narrow
// strip may have room for the second column a little farther back instead.
export const BACK_COLUMNS = [
  { x: 20.5, y: 8 },
  { x: 19, y: 15 },
  { x: 19, y: 2 },
  { x: 16, y: 18 },
  { x: 16, y: 4 },
  { x: 16, y: 0 },
];
const NEAR_X = DIE_WIDTH + Math.max(...BACK_COLUMNS.map(p => p.x)) + PREFERRED_GAP;
const NEAR_Y = COLUMN_HEIGHT + Math.max(...BACK_COLUMNS.map(p => p.y)) + PREFERRED_GAP;

/**
 * Horizontal slices through the two bottom dice and their shadows, relative
 * to the front die. The lower halves must sit on land. Prefer to fit the
 * entire bottom dice when possible. Test the widest slices first.
 */
function footprint(index, padding, full) {
  const back = BACK_COLUMNS[index];
  const slices = [];
  const half = DIE_WIDTH / 2;
  const bottom = Math.ceil(DIE_WIDTH * (SHADOW.y + SHADOW.ry) + padding);
  for (let dy = -back.y - bottom; dy <= bottom; dy++) {
    let left = Infinity;
    let right = -Infinity;
    for (const rear of [false, true]) {
      const x = rear ? -back.x : 0;
      const y = rear ? dy + back.y : dy;
      const pad = padding + 0.5; // Cover the half pixel between samples.
      const side = Math.max(0, Math.abs(y) - pad);
      // A corner-forward die has vertical sides and a tapered top and base.
      if (side <= 16 && (full || y >= -1.5 - pad)) {
        const width = Math.min(half + 0.3, (16.9 - side) / 0.55) + padding;
        left = Math.min(left, x - width);
        right = Math.max(right, x + width);
      }
      const shadowY =
        Math.max(0, Math.abs(y - SHADOW.y * DIE_WIDTH) - pad) / (SHADOW.ry * DIE_WIDTH);
      if (shadowY < 1) {
        const width = SHADOW.rx * DIE_WIDTH * Math.sqrt(1 - shadowY ** 2) + padding;
        left = Math.min(left, x + SHADOW.x * DIE_WIDTH - width);
        right = Math.max(right, x + SHADOW.x * DIE_WIDTH + width);
      }
    }
    if (left < right) slices.push({ dy, left, right });
  }
  return { index, slices: slices.sort((a, b) => b.right - b.left - (a.right - a.left)) };
}

const footprints = BACK_COLUMNS.map((_, index) => footprint(index, 2.6, false));
const wholeDice = footprint(0, 3, true);
const shapes = [wholeDice, ...footprints];

// Pair consecutive crossings to keep both arms of a crescent separate.
function scanLand(outline, sx, sy) {
  const lines = [];
  let top = Infinity;
  let bottom = -Infinity;
  for (let i = 0, j = outline.length - 2; i < outline.length; j = i, i += 2) {
    const x = outline[i] * sx;
    const y = outline[i + 1] * sy;
    const dx = outline[j] * sx - x;
    const end = outline[j + 1] * sy;
    const startRow = Math.ceil(Math.min(y, end));
    const endRow = Math.ceil(Math.max(y, end));
    top = Math.min(top, startRow);
    bottom = Math.max(bottom, endRow - 1);
    for (let row = startRow; row < endRow; row++) {
      (lines[row] ??= []).push(x + ((row - y) * dx) / (end - y));
    }
  }
  for (let row = top; row <= bottom; row++) {
    const line = lines[row];
    if (line.length === 2) {
      if (line[0] > line[1]) line.reverse();
    } else line.sort((a, b) => a - b);
  }
  return { lines, top, bottom };
}

// Intersect the allowable horizontal positions for every slice of the base.
// Most rows cross the land just once, so reuse the same range in that case.
function fitRow(lines, y, slices) {
  let ranges = [-Infinity, Infinity];
  for (const { dy, left, right } of slices) {
    const row = lines[y + dy];
    if (!row) return null;
    if (row.length === 2 && ranges.length === 2) {
      ranges[0] = Math.max(ranges[0], row[0] - left);
      ranges[1] = Math.min(ranges[1], row[1] - right);
      if (ranges[0] > ranges[1]) return null;
    } else {
      const next = [];
      for (let i = 0; i < ranges.length; i += 2) {
        for (let j = 0; j < row.length; j += 2) {
          const lo = Math.max(ranges[i], row[j] - left);
          const hi = Math.min(ranges[i + 1], row[j + 1] - right);
          if (lo <= hi) next.push(lo, hi);
        }
      }
      if (!next.length) return null;
      ranges = next;
    }
  }
  return ranges;
}

// First find a central position for the land alone. Only crowded lands
// need a second search that also checks the neighboring towers.
function chooseBase(slot, edge, bases) {
  const { id, top, bottom, lines, targetX, targetY } = slot;
  let selected = null;
  let best = Infinity;
  for (const shape of shapes) {
    const { index, slices } = shape;
    const back = BACK_COLUMNS[index];
    const penalty = shape === wholeDice ? 0 : 7;
    const first = Math.max(top, Math.ceil(edge + COLUMN_HEIGHT - DIE_WIDTH / 2 + back.y));
    for (let y = first; y <= bottom - 18; y += 2) {
      if (Math.abs(y - targetY) + penalty >= best) continue;
      const ranges = fitRow(lines, y, slices);
      if (!ranges) continue;
      for (let i = 0; i < ranges.length; i += 2) {
        const lo = ranges[i];
        const hi = ranges[i + 1];
        const steps = Math.max(1, Math.ceil((hi - lo) / 4));
        for (let j = 0; j <= steps; j++) {
          const x = lo + (j * (hi - lo)) / steps;
          let cost = Math.hypot(x - targetX, y - targetY) + penalty;
          if (cost >= best) continue;
          const point = { x, y, index };
          if (bases) {
            const room = closest(id, point, bases);
            cost += Math.max(0, PREFERRED_GAP - room) + Math.max(0, 5 - room) * 5;
          }
          if (cost < best) {
            selected = point;
            best = cost;
          }
        }
      }
    }
    if (selected && shape !== wholeDice) break;
  }
  return selected;
}

function gap(dx, dy) {
  return Math.max(Math.abs(dx) - DIE_WIDTH, Math.abs(dy) - COLUMN_HEIGHT);
}

// Test each column separately. Two staggered stacks can safely share the
// empty corners of their bounding boxes.
function clearance(a, b) {
  const x = a.x - b.x;
  const y = a.y - b.y;
  const left = BACK_COLUMNS[a.index];
  const right = BACK_COLUMNS[b.index];
  return Math.min(
    gap(x, y),
    gap(x - left.x, y - left.y),
    gap(x + right.x, y + right.y),
    gap(x - left.x + right.x, y - left.y + right.y)
  );
}

function closest(id, point, bases) {
  let room = Infinity;
  for (let i = 1; i < bases.length; i++) {
    const other = bases[i];
    if (i === id || !other) continue;
    if (Math.abs(point.x - other.x) > NEAR_X || Math.abs(point.y - other.y) > NEAR_Y) continue;
    room = Math.min(room, clearance(point, other));
  }
  return room;
}

function place(lands, top, sx, sy) {
  const slots = [];
  const bases = [];
  for (const [id, land] of lands) {
    // Leave room above and to the left of the front die for the rest of the pile.
    const slot = {
      id,
      ...scanLand(land.outline, sx, sy),
      targetX: land.stackCenter.x * sx + 6,
      targetY: land.stackCenter.y * sy + 11,
    };
    slot.ideal = chooseBase(slot, top * sy);
    if (!slot.ideal) return null;
    bases[id] = slot.ideal;
    slots.push(slot);
  }

  // Alternate the order so close neighbors can share an adjustment.
  for (let pass = 0; pass < 6; pass++) {
    let moved = false;
    for (const slot of slots) {
      const { id, ideal } = slot;
      const point =
        closest(id, ideal, bases) >= PREFERRED_GAP ? ideal : chooseBase(slot, top * sy, bases);
      if (point.x !== bases[id].x || point.y !== bases[id].y) {
        bases[id] = point;
        moved = true;
      }
    }
    if (!moved) break;
    slots.reverse();
  }
  if (bases.some((p, id) => closest(id, p, bases) < MIN_GAP)) return null;
  return bases.map(({ x, y, index }) => ({ x: x / sx, y: y / sy, index }));
}

/** One die width for the whole board. Auto stops at the readability limit. */
export function planStacks(geometry, bounds, scaleX, scaleY, minWidth = MIN_STACK_WIDTH) {
  const scale = Math.min(scaleX, scaleY);
  // A sliver of land can rule out a size. Try the smallest lands first.
  const lands = [...geometry.entries()].filter(([, land]) => land);
  lands.sort((a, b) => a[1].size - b[1].size);
  for (let percent = 94; percent >= 30; percent -= 4) {
    const unit = scale * (percent / 100);
    const width = DIE_WIDTH * unit;
    if (width < minWidth) break;
    const bases = place(lands, bounds.top, scaleX / unit, scaleY / unit);
    if (bases) return { width, bases, stacked: true };
  }
  return null;
}

/** Desired size for a single count and the attack arrow, in CSS pixels. */
export function countWidth(scaleX, scaleY = scaleX) {
  const desired = Math.max(20, 10 + 26 * scaleX, 35 * scaleX);
  return Math.min(44, desired, 60 * scaleX, 52 * scaleY);
}

/** Give neighboring counts a little room before reducing every number on a phone. */
export function planNumbers(centers, bounds, sx, sy) {
  const desired = countWidth(sx, sy);
  const ratio = SINGLE_HEIGHT / SINGLE_WIDTH;
  const bases = centers.map(center => center && { ...center });
  // These offsets keep the center inside the original hex, even at a corner.
  const maxX = 9;
  const maxY = 5;
  function shift(id, axis, amount, limit, low, high) {
    const center = centers[id][axis];
    const value = bases[id][axis] + amount;
    bases[id][axis] = Math.max(low, center - limit, Math.min(high, center + limit, value));
  }

  function pairs(visit) {
    bases.forEach((a, id) => {
      if (!a) return;
      for (let j = 1; j < id; j++) {
        const b = bases[j];
        if (b) visit(id, j, a.x - b.x, a.y - b.y);
      }
    });
  }

  if (bounds) {
    const { left, top, width, height } = bounds;
    const halfWidth = desired / (2 * sx);
    const halfHeight = (desired * ratio) / (2 * sy);
    pairs((a, b, dx, dy) => {
      const moveX = ((desired + 1) / sx - Math.abs(dx)) / 2;
      const moveY = (((desired + 1) * ratio) / sy - Math.abs(dy)) / 2;
      if (moveX <= 0 || moveY <= 0) return;
      if (moveX / maxX < moveY / maxY) {
        const step = moveX * Math.sign(dx);
        shift(a, 'x', step, maxX, left + halfWidth, left + width - halfWidth);
        shift(b, 'x', -step, maxX, left + halfWidth, left + width - halfWidth);
      } else {
        const step = moveY * Math.sign(dy);
        shift(a, 'y', step, maxY, top + halfHeight, top + height - halfHeight);
        shift(b, 'y', -step, maxY, top + halfHeight, top + height - halfHeight);
      }
    });
  }
  // Recheck every pair since moving a count may bring it closer to a third.
  let width = desired;
  pairs((a, b, dx, dy) => {
    width = Math.min(width, Math.max(Math.abs(dx) * sx, (Math.abs(dy) * sy) / ratio) - 1);
  });
  return { width: Math.max(1, width), bases, stacked: false };
}
