import { FillGradient, Texture } from 'pixi.js';
import { PLAYER_COLORS, BORDER_WIDTH } from './constants.js';
import { countWidth } from './stackLayout.js';

const LIGHT = [0xc9b2ff, 0xffa28b, 0xffdd7d, 0x88e9c9, 0xa2dcff, 0xffabdf, 0xd7f28d, 0xf8c9a6];
const SHADE = [0x9362ec, 0xf05b4e, 0xf6ab23, 0x2bbda3, 0x57a7e7, 0xe465af, 0x9bbc53, 0xbb8466];
const ROUND = { join: 'round', cap: 'round' };

/** The map shares one gradient per seat and a single repeating speckle tile. */
export function createLandPaint() {
  const fills = PLAYER_COLORS.map(
    (color, i) =>
      new FillGradient({
        type: 'linear',
        start: { x: 0, y: 0 },
        end: { x: 0.35, y: 1 },
        colorStops: [
          { offset: 0, color: LIGHT[i] },
          { offset: 0.36, color },
          { offset: 1, color: SHADE[i] },
        ],
      })
  );
  const size = 6;
  const pixels = new Uint8Array(size * size * 4);
  for (const pixel of [0, 1, size, size + 1]) pixels.fill(255, pixel * 4, pixel * 4 + 4);
  const texture = Texture.from(
    {
      resource: pixels,
      width: size,
      height: size,
      format: 'rgba8unorm',
      addressMode: 'repeat',
    },
    true
  );

  return {
    paint(gfx, outline, border, fill, seat) {
      gfx.clear();
      gfx.poly(outline).fill(fills[seat] ?? fill);
      gfx
        .poly(outline)
        .fill({ texture, textureSpace: 'global', alpha: 0.16 })
        .stroke({ ...ROUND, color: border, width: BORDER_WIDTH });
      gfx.poly(outline).stroke({ ...ROUND, width: 1.5, color: 0xffffff, alpha: 0.3, alignment: 1 });
    },
    destroy() {
      for (const fill of fills) fill.destroy();
      texture.destroy(true);
    },
  };
}

// Carry the pattern around corners. Restarting at each segment would draw
// solid rings on rounded hexes, whose shortest sides are only a few pixels.
export function dashedPath(gfx, points, dash, gap, closed = true) {
  let ink = true;
  let remaining = dash;
  let x = points[0];
  let y = points[1];
  const end = closed ? points.length + 2 : points.length;
  for (let i = 2; i < end; i += 2) {
    const nextX = points[i % points.length];
    const nextY = points[(i + 1) % points.length];
    const dx = nextX - x;
    const dy = nextY - y;
    const distance = Math.hypot(dx, dy);
    let d = 0;
    while (d < distance) {
      const step = Math.min(distance - d, remaining);
      if (ink) {
        gfx.moveTo(x + (dx * d) / distance, y + (dy * d) / distance);
        gfx.lineTo(x + (dx * (d + step)) / distance, y + (dy * (d + step)) / distance);
      }
      d += step;
      remaining -= step;
      if (remaining < 0.0001) {
        ink = !ink;
        remaining = ink ? dash : gap;
      }
    }
    x = nextX;
    y = nextY;
  }
}

export function paintHint(gfx, outline, theme, isTarget) {
  const color = isTarget ? theme.candidateTarget : theme.candidateAttacker;
  const width = isTarget ? 3.2 : 2.6;
  gfx
    .poly(outline)
    .fill({ color, alpha: isTarget ? 0.075 : 0.025 })
    .stroke({ ...ROUND, width: width + 2.5, color: theme.candidateHalo, alpha: 0.84 });
  dashedPath(gfx, outline, isTarget ? 5 : 3, 7);
  gfx.stroke({ ...ROUND, color, width });
}

export function paintSelection(gfx, outline, color) {
  gfx.clear();
  gfx.poly(outline).stroke({ ...ROUND, color: 0x201e3b, width: 8 });
  gfx.poly(outline).stroke({ ...ROUND, color, width: 4.5 });
}

/** Draw the links underneath the stacks. All lengths here are in CSS pixels. */
export function paintRoutes(gfx, layout, preview, group, showConnections) {
  const { centers, scaleX, scaleY } = layout;
  gfx.clear();
  if (!preview && !group) return;
  gfx.scale.set(1 / scaleX, 1 / scaleY);
  // Aim at the middle of each visible stack, including a partial rear column.
  const point = id => {
    const center = layout.sizes?.[id]?.center ?? centers[id];
    return [center.x * scaleX, center.y * scaleY];
  };
  const width = countWidth(scaleX, scaleY);
  const unit = width / 37;

  function link([a, b], dashed) {
    const path = [...point(a), ...point(b)];
    for (const rim of [true, false]) {
      if (dashed) dashedPath(gfx, path, 4 * unit, 10 * unit, false);
      else gfx.moveTo(path[0], path[1]).lineTo(path[2], path[3]);
      gfx.stroke({
        ...ROUND,
        width: (rim ? 7 : dashed ? 4 : 3.2) * unit,
        color: rim ? 0x30204f : dashed ? 0xffdc58 : 0x805bbc,
        alpha: rim ? 0.8 : 1,
      });
    }
  }
  if (group || showConnections) {
    for (const pair of (group ?? preview).links) link(pair, false);
    if (!group) for (const pair of preview.newLinks) link(pair, true);
  }
  if (group) return;
  const [x, y] = point(preview.from);
  const arrow = fitAttackArrow(layout, preview, point, width);
  gfx
    .circle(x, y, width * 0.86)
    .fill({ color: 0xffffff, alpha: 0.11 })
    .stroke({ color: 0xffffff, width: 1.5 * unit, alpha: 0.65 });
  for (const rim of [true, false]) {
    const color = rim ? 0x24223d : 0xffdf55;
    gfx
      .moveTo(...arrow.tail)
      .quadraticCurveTo(...arrow.curve, ...arrow.end)
      .stroke({ ...ROUND, color, width: (rim ? 10 : 5) * unit });
    gfx
      .poly(arrow.head)
      .fill(color)
      .stroke({ ...ROUND, color, width: (rim ? 6 : 1.75) * unit });
  }
}

/** Find a visible arrow in screen space, only when a preview or its layout changes. */
function fitAttackArrow(
  { centers, bounds, scaleX, scaleY, sizes = [] },
  { from, to },
  point,
  width
) {
  const unit = width / 37;
  const [x, y] = point(from);
  const [tx, ty] = point(to);
  const distance = Math.hypot(tx - x, ty - y);
  const angle = Math.atan2(ty - y, tx - x);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const toPoint = (u, v) => [x + u * cos - v * sin, y + u * sin + v * cos];
  // Distance from the center to the edge of the fitted piece along a ray.
  const reach = (id, dx, dy) => {
    const box = sizes[id];
    if (!box) return width * 0.65;
    return Math.min(box.width / Math.abs(dx), box.height / Math.abs(dy)) / 2 + 5 * unit;
  };

  // Compare the head and middle of each arc against the board and the
  // fitted pieces, including bystanders tucked between two irregular lands.
  function clearance([cx, cy]) {
    let room = Math.min(
      cx - bounds.left * scaleX,
      (bounds.left + bounds.width) * scaleX - cx,
      cy - bounds.top * scaleY,
      (bounds.top + bounds.height) * scaleY - cy
    );
    for (let id = 1; id < centers.length; id++) {
      if (!centers[id]) continue;
      const box = sizes[id];
      const center = box?.center ?? centers[id];
      const dx = Math.abs(center.x * scaleX - cx);
      const dy = Math.abs(center.y * scaleY - cy);
      room = Math.min(
        room,
        Math.max(dx - (box?.width ?? width) / 2, dy - (box?.height ?? width) / 2)
      );
    }
    return room;
  }

  function arc(start, finish, offset, bend, side) {
    const tip = Math.min(15 * unit, (finish - start) * 0.58);
    const head = [
      toPoint(finish, offset * side),
      toPoint(finish - tip, (offset - tip * 0.21) * side),
      toPoint(finish - tip * 0.57, (offset + tip * 0.94) * side),
    ];
    const middle = (start + finish) / 2;
    const room = Math.min(...head.map(clearance));
    const path = clearance(toPoint(middle, (side * (offset + bend)) / 2));
    return {
      score: room + Math.min(0, path - 4 * unit) * 0.25,
      head: head.flat(),
      tail: toPoint(start, (offset + unit) * side),
      curve: toPoint(middle, side * bend),
      end: toPoint(finish - tip * 0.54, (offset + tip * 0.3) * side),
    };
  }

  const start = reach(from, cos, sin);
  const finish = distance - reach(to, cos, sin);
  let arrow;
  // Prefer the direct path. If a third stack crowds the target, pull the
  // arrowhead back along the same line before trying a wider arc.
  for (const end of [finish, finish - width * 0.65]) {
    if (end - start < width * 0.45) break;
    const candidate = arc(start, end, unit, Math.min(19 * unit, distance * 0.15), -1);
    if (!arrow || candidate.score > arrow.score) arrow = candidate;
    if (arrow.score >= 2 * unit) break;
  }
  const offset = Math.max(width * 0.7, reach(from, sin, cos), reach(to, sin, cos));
  // If both sides are blocked, shorten the arc to mark the border.
  for (const [gap, fraction] of [
    [offset, 0.88],
    [offset + width * 0.3, 0.88],
    [offset * 0.65, 0.65],
    [offset * 0.35, 0.6],
  ]) {
    if (arrow && arrow.score >= 2 * unit) break;
    for (const sign of [-1, 1]) {
      const candidate = arc(
        distance * (1 - fraction),
        distance * fraction,
        gap,
        gap + width * 0.65,
        sign
      );
      if (!arrow || candidate.score > arrow.score) arrow = candidate;
    }
  }
  return arrow;
}
