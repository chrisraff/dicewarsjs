// @vitest-environment jsdom
import { Container } from 'pixi.js';
import { createGame } from '../../src/engine/index.js';
import { MAX_DICE } from '../../src/engine/constants.js';
import { MAP_SIZE_PRESETS } from '../../src/utils/config.js';
import { HexGridRenderer } from '../../src/renderer/HexGridRenderer.js';
import { cellAt, fitBoard } from '../../src/renderer/boardGeometry.js';
import { stackArt } from '../../src/renderer/stackArt.js';
import {
  MIN_STACK_WIDTH,
  SINGLE_HEIGHT,
  SINGLE_WIDTH,
  planNumbers,
  planStacks,
} from '../../src/renderer/stackLayout.js';

function board(size, playerCount, seed, width, height) {
  const game = createGame({ ...MAP_SIZE_PRESETS[size], playerCount, seed });
  const grid = new HexGridRenderer(new Container());
  grid.setColorBlindMode(true); // Solid land paint needs no canvas in jsdom.
  grid.drawMap(game);
  const { bounds, container, _geometry: geometry } = grid;
  const fit = fitBoard({ width, height, left: 0, top: 0 }, bounds, container);
  const x = fit.scaleX * container.scale.x;
  const y = fit.scaleY * container.scale.y;
  grid.destroy();
  return { game, geometry, bounds, x, y };
}

describe('stack placement on generated maps', () => {
  it.each([
    ['small', 4, 1101, 1410, 780],
    ['medium', 7, 22600, 728, 449],
    ['large', 8, 61, 728, 449],
    ['large', 8, 14, 1390, 800],
  ])('makes room for eight dice everywhere on %s (%i players, seed %i)', (...args) => {
    const { game, geometry, bounds, x, y } = board(...args);
    const { width, bases } = planStacks(geometry, bounds, x, y);
    expect(width).toBeGreaterThanOrEqual(MIN_STACK_WIDTH);
    const four = stackArt(4, 0, false, 'stacks');
    const columnHeight = (four.height * width) / four.unit;
    const columns = [];
    for (let id = 1; id < game.areas.length; id++) {
      const area = game.areas[id];
      if (!area?.size) continue;
      const base = bases[id];
      // Measure the rendered art, independently of the planner's collision checks.
      const art = stackArt(MAX_DICE, area.owner, false, 'stacks', base.index);
      const scale = width / art.unit;
      const cx = base.x * x - art.base.x * scale;
      const cy = base.y * y - art.base.y * scale;
      const halfHeight = (art.height * scale) / 2;
      expect(cy - halfHeight).toBeGreaterThanOrEqual(bounds.top * y);
      expect(cy + halfHeight).toBeLessThanOrEqual((bounds.top + bounds.height) * y);
      expect(cx - (art.width * scale) / 2).toBeGreaterThanOrEqual(bounds.left * x);
      expect(cx + (art.width * scale) / 2).toBeLessThanOrEqual((bounds.left + bounds.width) * x);

      for (const { x: dx, y: dy, rx, ry } of art.shadows) {
        for (let a = 0; a < 8; a++) {
          const angle = (a * Math.PI) / 4;
          const px = cx + (dx + rx * Math.cos(angle)) * scale;
          const py = cy + (dy + ry * Math.sin(angle)) * scale;
          expect(area.cells).toContain(cellAt(px / x, py / y, game.grid));
        }
      }
      for (const tile of [art.tiles[0], art.tiles[4]]) {
        const px = cx + tile.x * scale;
        const py = cy + tile.y * scale;
        expect(area.cells).toContain(cellAt(px / x, py / y, game.grid));
        columns.push({ id, px, py });
      }
    }

    let gap = Infinity;
    for (const a of columns) {
      for (const b of columns) {
        if (a.id >= b.id) continue;
        const dx = Math.abs(a.px - b.px) - width;
        const dy = Math.abs(a.py - b.py) - columnHeight;
        gap = Math.min(gap, Math.max(dx, dy));
      }
    }
    expect(gap).toBeGreaterThanOrEqual(1);
  });

  it('falls back on a tight map even when the outer viewport is desktop sized', () => {
    const { geometry, bounds, x, y } = board('large', 8, 14, 728, 449);
    expect(planStacks(geometry, bounds, x, y)).toBeNull();
    const forced = planStacks(geometry, bounds, x, y, 0);
    expect(forced.width).toBeLessThan(MIN_STACK_WIDTH);
    expect(forced.bases.filter(Boolean)).toHaveLength(geometry.filter(Boolean).length);
  });

  it.each([
    [26, 366, 405, 18],
    [11, 573, 194, 12],
  ])(
    'separates nearby numbers inside their original hexes (seed %i, %i × %i)',
    (seed, w, h, minimum) => {
      const { game, geometry, bounds, x, y } = board('large', 8, seed, w, h);
      const centers = geometry.map(land => land.center);
      const { bases, width } = planNumbers(centers, bounds, x, y);
      expect(width).toBeGreaterThanOrEqual(minimum);
      const height = (width * SINGLE_HEIGHT) / SINGLE_WIDTH;
      let gap = Infinity;
      bases.forEach((base, id) => {
        expect(cellAt(base.x, base.y, game.grid)).toBe(
          cellAt(centers[id].x, centers[id].y, game.grid)
        );
        expect((base.x - bounds.left) * x).toBeGreaterThanOrEqual(width / 2);
        expect((bounds.left + bounds.width - base.x) * x).toBeGreaterThanOrEqual(width / 2);
        expect((base.y - bounds.top) * y).toBeGreaterThanOrEqual(height / 2);
        expect((bounds.top + bounds.height - base.y) * y).toBeGreaterThanOrEqual(height / 2);
        for (let j = 1; j < id; j++) {
          if (!bases[j]) continue;
          const dx = Math.abs(base.x - bases[j].x) * x - width;
          const dy = Math.abs(base.y - bases[j].y) * y - height;
          gap = Math.min(gap, Math.max(dx, dy));
        }
      });
      expect(gap).toBeGreaterThan(0.99);
    }
  );
});
