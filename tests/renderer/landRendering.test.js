// @vitest-environment jsdom
import { Container } from 'pixi.js';
import { createGame } from '../../src/engine/index.js';
import { HexGridRenderer } from '../../src/renderer/HexGridRenderer.js';
import { animateReinforcements } from '../../src/renderer/ReinforcementAnimation.js';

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

  it('leaves the coast intact and repaints only changed owners', () => {
    const [a, b] = ids;
    const draw = vi.spyOn(grid, 'redrawTerritory');
    const clear = vi.spyOn(grid._coast, 'clear');
    grid.setHighlight('from', a);
    grid.setCandidateHighlights([b], 'target');
    grid.setFocusHighlight(b);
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
  });
});

describe('reinforcement flashes', () => {
  let ticker;
  let changes;

  beforeEach(() => {
    const callbacks = new Set();
    ticker = {
      add: fn => callbacks.add(fn),
      remove: fn => callbacks.delete(fn),
      advance: deltaMS => callbacks.forEach(fn => fn({ deltaMS })),
      get count() {
        return callbacks.size;
      },
    };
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
