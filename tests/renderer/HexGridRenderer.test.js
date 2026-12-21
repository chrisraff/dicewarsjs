// @vitest-environment jsdom
import { stubCanvas, testTicker } from './fixtures.js';
import { COLORBLIND_PLAYER_COLORS, PLAYER_COLORS } from '../../src/renderer/constants.js';
import { Container } from 'pixi.js';
import { createGame } from '../../src/engine/index.js';
import { THEMES } from '../../src/renderer/themes.js';
import { HexGridRenderer } from '../../src/renderer/HexGridRenderer.js';
import { animateReinforcements } from '../../src/renderer/effects.js';

function board(maxAreas) {
  return createGame({ playerCount: 2, seed: 221, mapWidth: 20, mapHeight: 24, maxAreas });
}

let grid;
let state;
let ids;

beforeEach(() => {
  grid = new HexGridRenderer(new Container());
  // Exercise real Pixi geometry and resources. The flat palette skips the gradient canvas in jsdom.
  grid.setColorBlindMode(true);
  state = board(20);
  grid.drawMap(state);
  ids = grid._territoryGfx.flatMap((gfx, id) => (gfx ? [id] : []));
});

afterEach(() => {
  if (!grid.container.destroyed) grid.destroy();
  vi.restoreAllMocks();
});

describe('land and coast lifecycle', () => {
  it('isolates batched land from the overlays and preserves the shared border order', () => {
    const land = grid._land;
    expect(land.isRenderGroup).toBe(true);
    expect(land.children).toEqual(grid._territoryGfx.filter(Boolean).reverse());
    for (const gfx of land.children) expect(gfx.context.batchMode).toBe('batch');
    expect(grid.container.children).toEqual([
      grid._coast,
      land,
      grid._reinforcements,
      grid._highlightCandidates,
      grid._highlightFocus,
      grid._highlightFrom,
      grid._highlightTo,
      grid._routes,
    ]);
  });

  it('releases the old land contexts and replaces the coast on a smaller map', () => {
    const { _coast: coast, _land: land } = grid;
    const contexts = land.children.map(gfx => gfx.context);
    grid.setAttackPreview(null, { ids: [ids[0]], links: [ids.slice(0, 2)] }, true);
    grid.drawMap(board(10));

    expect(contexts.every(context => context.destroyed)).toBe(true);
    expect(grid._land).toBe(land);
    expect(land.children.length).toBeLessThan(contexts.length);
    expect(land.children.every(gfx => gfx.alpha === 1)).toBe(true);
    expect(grid._coast).toBe(coast);
    expect(coast.context.instructions.filter(i => i.action === 'fill')).toHaveLength(
      land.children.length
    );
    grid.setScale(0.8, 0.9);
    expect(grid._routes.context.instructions).toHaveLength(0);
  });

  it('reports an empty trace before submitting an invalid coast or territory to Pixi', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const missing = ids[0];
    state.areas[missing].cells = [];
    grid.drawMap(state);
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining('drawMap'),
      missing,
      expect.any(String)
    );
    expect(grid._territoryGfx[missing]).toBeNull();
    expect(grid._coast.context.instructions.filter(i => i.action === 'fill')).toHaveLength(
      ids.length - 1
    );
  });

  it('repaints the same land with gradients or flat color-blind fills', () => {
    stubCanvas();
    const [id] = ids;
    const { owner } = state.areas[id];
    const land = grid._territoryGfx[id];
    const fill = () => land.context.instructions.find(i => i.action === 'fill').data.style;
    const flat = fill();
    expect(flat.color).toBe(COLORBLIND_PLAYER_COLORS[owner]);
    grid.setColorBlindMode(false);
    expect(grid.getPlayerColor(owner)).toBe(PLAYER_COLORS[owner]);
    expect(fill().texture).not.toBe(flat.texture);
    grid.setColorBlindMode(true);
    expect(fill().color).toBe(flat.color);
  });

  it('leaves the coast intact and repaints only changed owners', () => {
    const [a, b] = ids;
    const draw = vi.spyOn(grid, 'redrawTerritory');
    const clear = vi.spyOn(grid._coast, 'clear');
    grid.setHighlight('from', a);
    grid.setCandidateHighlights([b], 'target');
    grid.setFocusHighlight(a);
    grid.setScale(0.8, 0.7);
    const reinforced = structuredClone(state);
    reinforced.areas[b].dice = state.areas[b].dice === 1 ? 2 : 1;
    grid.updateFromState(state, reinforced);
    expect(draw).not.toHaveBeenCalled();

    const conquered = structuredClone(reinforced);
    conquered.areas[a].owner = 1 - state.areas[a].owner;
    grid.updateFromState(reinforced, conquered);
    expect(draw).toHaveBeenCalledExactlyOnceWith(a, conquered);
    expect(clear).not.toHaveBeenCalled();
    expect(grid._highlightFocus.visible).toBe(true);
    expect(grid._highlightFocus.context.instructions).toHaveLength(3);
  });
});

describe('reinforcement flashes', () => {
  let ticker;
  let changes;

  beforeEach(() => {
    ticker = testTicker();
    changes = ids.slice(0, 3).map(areaId => ({ areaId, oldDice: 1, newDice: 2 }));
  });

  it('uses the rounded outlines and updates only the overlay as flashes begin and expire', async () => {
    const overlay = grid._reinforcements;
    const poly = vi.spyOn(overlay, 'poly');
    const clear = vi.spyOn(overlay, 'clear');
    const paint = vi.spyOn(grid, 'redrawTerritory');
    const run = animateReinforcements(changes, grid, ticker);
    ticker.advance(10);
    expect(poly).toHaveBeenCalledExactlyOnceWith(grid._geometry[ids[0]].outline);
    ticker.advance(20);
    expect(clear).toHaveBeenCalledTimes(1);
    ticker.advance(10);
    expect(overlay.context.instructions).toHaveLength(2);
    ticker.advance(180);
    expect(overlay.context.instructions).toHaveLength(2);
    expect(poly.mock.calls.slice(-2).map(([points]) => points)).toEqual(
      ids.slice(1, 3).map(id => grid._geometry[id].outline)
    );
    ticker.advance(100);
    await run;
    expect(ticker.count).toBe(0);
    expect(overlay.context.instructions).toHaveLength(0);
    expect(paint).not.toHaveBeenCalled();
  });

  it.each(['quit', 'map change', 'destroy', 'empty replacement'])(
    'releases the waiting turn on %s',
    async reason => {
      const run = animateReinforcements(changes, grid, ticker);
      ticker.advance(10);
      const context = grid._reinforcements.context;
      if (reason === 'quit') grid.clearHighlights();
      if (reason === 'map change') grid.drawMap(board(10));
      if (reason === 'destroy') grid.destroy();
      if (reason === 'empty replacement') await animateReinforcements([], grid, ticker);
      expect(ticker.count).toBe(0);
      await run;
      ticker.advance(40);
      if (reason === 'destroy') expect(context.destroyed).toBe(true);
      else expect(context.instructions).toHaveLength(0);
    }
  );

  it('detaches the tick and releases the waiting turn if drawing a flash fails', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(grid._reinforcements, 'poly').mockImplementationOnce(() => {
      throw new Error('failed to draw');
    });
    const run = animateReinforcements(changes, grid, ticker);
    ticker.advance(16);
    await run;
    expect(error).toHaveBeenCalledOnce();
    expect(ticker.count).toBe(0);
    expect(grid._reinforcements.context.instructions).toHaveLength(0);
  });
});

// Use Pixi's recorded paths so these checks also cover the real Graphics API.
const commands = gfx => gfx.context.instructions;
const strokes = gfx =>
  commands(gfx)
    .filter(i => i.action === 'stroke')
    .map(i => i.data);

describe('board hints and keyboard focus', () => {
  it('distinguishes attackers and targets by color, stroke weight and fill even on the flat palette', () => {
    const hints = grid._highlightCandidates;
    grid.setCandidateHighlights(ids.slice(0, 3));
    expect(hints.visible).toBe(true);
    const attackers = strokes(hints);
    expect(attackers).toHaveLength(6);
    const wash = commands(hints)[0].data.style.alpha;
    for (let i = 0; i < attackers.length; i += 2) {
      const rim = attackers[i].style;
      const core = attackers[i + 1].style;
      expect(rim.color).toBe(THEMES.dark.candidateHalo);
      expect(rim.width).toBeGreaterThan(core.width);
      expect(core.color).toBe(THEMES.dark.candidateAttacker);
    }
    grid.setCandidateHighlights([ids[0]], 'target');
    const targets = strokes(hints);
    expect(targets).toHaveLength(2);
    expect(targets[1].style.color).toBe(THEMES.dark.candidateTarget);
    expect(targets[1].style.width).toBeGreaterThan(attackers[1].style.width);
    expect(targets[1].path.instructions.length).toBeGreaterThan(2);
    expect(commands(hints)[0].data.style.alpha).toBeGreaterThan(wash);
  });

  it('repaints all active hints and selections when the theme changes', () => {
    const [from, to] = ids;
    grid.setHighlight('from', from);
    grid.setHighlight('to', to);
    grid.setCandidateHighlights([to], 'target');
    grid.setTheme(THEMES.light);
    for (const [layer, key] of [
      [grid._highlightCandidates, 'candidateTarget'],
      [grid._highlightFrom, 'highlightFrom'],
      [grid._highlightTo, 'highlightColor'],
    ]) {
      expect(layer.visible).toBe(true);
      expect(strokes(layer).at(-1).style.color).toBe(THEMES.light[key]);
    }
  });

  it('clears the selection without losing keyboard focus and clears everything on exit', () => {
    const [a, b] = ids;
    const hints = grid._highlightCandidates;
    const focus = grid._highlightFocus;
    grid.setCandidateHighlights([a, b]);
    grid.setFocusHighlight(a);
    grid.setFocusHighlight(b);
    grid.clearFocusHighlight();
    expect(hints.visible).toBe(true);
    expect(strokes(hints)).toHaveLength(4);
    grid.setFocusHighlight(a);
    grid.setHighlight('from', a);
    grid.setHighlight('to', b);
    grid.clearSelectionHighlights();
    for (const layer of [hints, grid._highlightFrom, grid._highlightTo]) {
      expect(layer.visible).toBe(false);
      expect(commands(layer)).toHaveLength(0);
    }
    expect(focus.visible).toBe(true);
    expect(strokes(focus).at(-1).style.color).toBe(0xffffff);
    grid.clearHighlights();
    expect(focus.visible).toBe(false);
    expect(commands(focus)).toHaveLength(0);
  });

  it('discards stale hints on map changes and rejects malformed requests', () => {
    expect(() => grid.setCandidateHighlights(null)).toThrow(TypeError);
    expect(() => grid.setCandidateHighlights(ids, 'targets')).toThrow(TypeError);
    grid.setCandidateHighlights(ids);
    grid.drawMap(board(10));
    grid.setTheme(THEMES.light);
    expect(grid._highlightCandidates.visible).toBe(false);
    expect(commands(grid._highlightCandidates)).toHaveLength(0);
  });

  it('hides invalid rings, warns once per ring per map, and still paints valid ids', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const [a, b] = ids;
    for (const id of [a, 9999, 9999]) {
      grid.setFocusHighlight(id);
      grid.setHighlight('from', id);
      grid.setHighlight('to', id);
    }
    expect(warn).toHaveBeenCalledTimes(3);
    for (const layer of [grid._highlightFocus, grid._highlightFrom, grid._highlightTo]) {
      expect(layer.visible).toBe(false);
      expect(commands(layer)).toHaveLength(0);
    }
    grid.setFocusHighlight(b);
    expect(grid._highlightFocus.visible).toBe(true);
    grid.drawMap(state);
    grid._geometry[a].outline = [];
    grid.setFocusHighlight(a);
    grid.setHighlight('from', a);
    expect(warn).toHaveBeenCalledTimes(5);
    grid.setCandidateHighlights([a, b, 9999]);
    expect(warn).toHaveBeenLastCalledWith(
      expect.stringContaining('setCandidateHighlights'),
      [a, 9999],
      expect.any(String)
    );
    expect(strokes(grid._highlightCandidates)).toHaveLength(2);
    grid.setCandidateHighlights([a]);
    expect(grid._highlightCandidates.visible).toBe(false);
  });
});

describe('attack routes and group inspection', () => {
  const routes = () => strokes(grid._routes).map(s => s.path.instructions);
  const curves = () => routes().filter(path => path.at(-1).action === 'quadraticCurveTo');
  const head = () => routes().at(-1).at(-1).data[0];

  function battle([from, to, joined]) {
    return {
      from,
      to,
      links: [[from, joined]],
      newLinks: [[to, joined]],
      attackerDice: 4,
      defenderDice: 3,
    };
  }

  it('repaints solid links, dashed bridges and the arrow independently of board hints', () => {
    const preview = battle(ids);
    grid.setAttackPreview(preview, null, true);
    expect(routes().some(path => path.length > 2)).toBe(true);
    expect(routes().some(path => path.length === 2 && path[1].action === 'lineTo')).toBe(true);
    expect(curves()).toHaveLength(2);
    const first = commands(grid._routes)[0];
    grid.clearCandidateHighlights();
    expect(commands(grid._routes)[0]).toBe(first);
    grid.setAttackPreview(preview, null, false);
    expect(routes().some(path => path.length > 2)).toBe(false);
    expect(curves()).toHaveLength(2);
    grid.setScale(0.5, 0.8);
    expect(grid._routes.scale).toMatchObject({ x: 2, y: 1.25 });
    grid.setAttackPreview(null, null, true);
    expect(commands(grid._routes)).toHaveLength(0);
  });

  it('bends around close stacks on the side with room, clear of the coast and other pieces', () => {
    const preview = { ...battle(ids), attackerDice: 8, defenderDice: 8 };
    const [from, to, neighbor] = ids;
    grid.bounds = { left: 0, top: 0, width: 300, height: 300 };
    grid.centers = [];
    grid.centers[from] = { x: 100, y: 100 };
    grid.centers[to] = { x: 140, y: 100 };
    grid.centers[neighbor] = { x: 120, y: 60 };
    grid.setAttackPreview(preview, null, false);
    const arc = () => curves()[0];
    expect(arc()[1].data[1]).toBeGreaterThan(130);
    expect(arc()[0].data[1]).toBeGreaterThan(125);
    grid.bounds.height = 121;
    grid.centers[neighbor].y = 145;
    grid.setAttackPreview(preview, null, false);
    expect(arc()[1].data[1]).toBeLessThan(70);
    expect(arc()[0].data[1]).toBeLessThan(75);
  });

  it('anchors navigation on the land and moves links up as the towers grow', () => {
    const [from, to] = ids;
    const bases = grid.centers.slice();
    const group = { ids: [from, to], links: [[from, to]] };
    grid.setAttackPreview(null, group, true);
    for (const height of [24, 68]) {
      const sizes = [];
      for (const id of group.ids) {
        const base = { x: bases[id].x + 8, y: bases[id].y + 10 };
        const center = { x: base.x, y: base.y - height / 2 };
        sizes[id] = { width: 22, height, base, center };
      }
      grid.setScale(1, 1, sizes);
      expect(routes()[0].flatMap(step => step.data)).toEqual([
        sizes[from].center.x,
        sizes[from].center.y,
        sizes[to].center.x,
        sizes[to].center.y,
      ]);
      for (const id of group.ids) {
        expect(grid.centers[id]).toEqual(sizes[id].base);
        expect(grid._geometry[id].center).toEqual(bases[id]);
      }
    }
  });

  it('routes the same pending attack around the new pieces after a style change', () => {
    const preview = battle(ids);
    const [from, to] = ids;
    grid.centers = [];
    grid.bounds = { left: 0, top: 0, width: 300, height: 300 };
    grid.centers[from] = { x: 100, y: 140 };
    grid.centers[to] = { x: 161, y: 140 };
    const sizes = (width, height) => {
      const result = [];
      result[from] = result[to] = { width, height };
      return result;
    };
    grid.setScale(1, 1, sizes(25, 25));
    grid.setAttackPreview(preview, null, false);
    expect(Math.abs(head()[1] - 140)).toBeLessThan(5);
    grid.setScale(1, 1, sizes(42, 73));
    // Both columns reach 36.5px above and below the line of attack.
    expect(Math.abs(head()[1] - 140)).toBeGreaterThan(36.5);
    expect(grid._preview).toBe(preview);
  });

  it('keeps the arrowhead out of a third stack at the edge of the map', () => {
    const [from, to, neighbor] = ids;
    grid.centers = [];
    grid.bounds = { left: 0, top: 0, width: 600, height: 345 };
    const sizes = [];
    for (const [id, x, y, width, height] of [
      [from, 405, 20, 34, 55],
      [to, 243, 20, 23, 55],
      [neighbor, 270, 48, 24, 41],
    ]) {
      grid.centers[id] = { x, y };
      sizes[id] = { width, height };
    }
    grid.setScale(1, 1, sizes);
    grid.setAttackPreview(battle(ids), null, false);
    const points = head();
    for (let i = 0; i < points.length; i += 2) {
      expect(points[i + 1]).toBeGreaterThan(0);
      expect(points[i] > 282 || points[i + 1] < 27.5).toBe(true);
    }
  });

  it('focuses only one connected group, even when preview links were switched off', () => {
    const [a, b, c] = ids;
    const preview = battle(ids);
    const group = { ids: [a, c], links: [[a, c]] };
    grid.setAttackPreview(preview, group, false);
    expect(grid._territoryGfx[a].alpha).toBe(1);
    expect(grid._territoryGfx[b].alpha).toBeLessThan(1);
    expect(grid._territoryGfx[c].alpha).toBe(1);
    expect(routes().length).toBeGreaterThan(0);
    expect(curves().length > 0).toBe(false);
    grid.setAttackPreview(preview, null, false);
    expect(grid._territoryGfx[b].alpha).toBe(1);
    expect(curves().length > 0).toBe(true);
  });

  it('allows every drawn piece center to select the matching territory and treats the outside as water', () => {
    for (const [id, center] of grid.centers.entries()) {
      if (center) expect(grid.hitTest(center.x, center.y)).toBe(id);
    }
    expect(grid.hitTest(-1, 0)).toBe(0);
    expect(grid.hitTest(2, 0)).toBe(0);
    expect(grid.hitTest(13, -8)).toBe(0);
    expect(grid.hitTest(560, 120)).toBe(0);
  });
});
