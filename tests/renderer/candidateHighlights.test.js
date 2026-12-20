// @vitest-environment jsdom
/**
 * HexGridRenderer — the overlay layers
 *
 * Mostly the board-hint layer this file was written for, plus the guards the
 * single-territory overlays share with it: the missing-border report (#211
 * item 4) and the keyboard focus ring's survival of a territory repaint (#211
 * item 3). They live here because they need the same PixiJS mock and the same
 * real-board `makeRenderer`, and because half the invariants below are already
 * about how the hint layer and the focus ring stay out of each other's way.
 *
 * The hint layer outlines every territory the human can act on right now.
 * It has to paint a *set* into one Graphics (the selection overlays only
 * ever hold one territory), stay beneath the from/to selection and the keyboard
 * focus ring so those keep the eye, and go down with the selection at every
 * mid-game clear — `clearSelectionHighlights()`, which leaves the focus ring
 * alone (#211 item 3) — as well as with the full `clearHighlights()`.
 *
 * Only the GPU-touching PixiJS surface (Container, Graphics) is stubbed; the
 * board is a real engine map, so the borders traced here are real geometry.
 */

import { createGame } from '../../src/engine/index.js';
import { THEMES } from '../../src/renderer/themes.js';

vi.mock('pixi.js', () => {
  class MockContainer {
    constructor() {
      this.children = [];
      this.x = 0;
      this.y = 0;
      this.scale = { set: () => {} };
    }

    addChild(child) {
      this.children.push(child);
      return child;
    }

    addChildAt(child, index) {
      this.children.splice(index, 0, child);
      return child;
    }

    removeChildren() {
      return this.children.splice(0);
    }
  }

  class MockGraphics {
    constructor() {
      this.context = { batchMode: 'auto' };
      this.visible = true;
      this.alpha = 1;
      /** Every shape appended since the last clear(): { fill, stroke } */
      this.shapes = [];
      this.clears = 0;
      this.scale = { set: vi.fn() };
      this._pending = null;
    }

    clear() {
      this.clears++;
      this.shapes = [];
      this._pending = null;
      return this;
    }

    poly(points) {
      this._pending = { points };
      this.shapes.push(this._pending);
      return this;
    }

    moveTo(x, y) {
      if (!this._pending || this._pending.stroke) this.poly();
      (this._pending.segments ??= []).push([x, y]);
      return this;
    }
    lineTo(x, y) {
      this._pending.segments.at(-1).push(x, y);
      return this;
    }
    quadraticCurveTo(...points) {
      this._pending.curve = points;
      return this;
    }
    circle() {
      return this.poly();
    }

    fill(style) {
      if (this._pending) this._pending.fill = style;
      return this;
    }

    stroke(style) {
      if (this._pending) this._pending.stroke = style;
      return this;
    }

    destroy() {}
  }

  return {
    Container: MockContainer,
    Graphics: MockGraphics,
    FillGradient: class {
      destroy() {}
    },
    Texture: { from: () => ({ destroy() {} }) },
  };
});

const { HexGridRenderer } = await import('../../src/renderer/HexGridRenderer.js');

/** A real (small, deterministic) board, so border tracing is exercised for real. */
function makeBoard() {
  return createGame({ playerCount: 2, mapWidth: 20, mapHeight: 24, maxAreas: 20 });
}

function makeRenderer() {
  const parent = { addChild: c => c };
  const renderer = new HexGridRenderer(parent);
  const state = makeBoard();
  renderer.drawMap(state);
  // Territories that actually exist on this board (drawMap traced a border).
  const drawn = [];
  for (let a = 1; a < state.areas.length && drawn.length < 3; a++) {
    if (renderer._geometry[a]?.outline.length) drawn.push(a);
  }
  return { renderer, state, drawn };
}

describe('setCandidateHighlights', () => {
  it('paints every requested territory into the single candidate layer', () => {
    const { renderer, drawn } = makeRenderer();
    const layer = renderer._highlightCandidates;

    renderer.setCandidateHighlights(drawn, 'attacker');

    expect(layer.visible).toBe(true);
    // Two passes per territory: the dark rim, then the bright core on top.
    expect(layer.shapes).toHaveLength(drawn.length * 2);
  });

  it('rims every ring in the dark halo so it reads on the bright player palette', () => {
    const { renderer, drawn } = makeRenderer();
    const layer = renderer._highlightCandidates;

    renderer.setCandidateHighlights([drawn[0]], 'target');
    const [rim, core] = layer.shapes;

    expect(rim.stroke.color).toBe(THEMES.dark.candidateHalo);
    expect(rim.stroke.width).toBeGreaterThan(core.stroke.width);
    expect(core.segments.length).toBeGreaterThan(1); // Only the inner stroke is dashed.
    expect(core.stroke.color).toBe(THEMES.dark.candidateTarget);
  });

  it('gives targets a different treatment from attack candidates', () => {
    const { renderer, drawn } = makeRenderer();
    const layer = renderer._highlightCandidates;

    renderer.setCandidateHighlights([drawn[0]], 'attacker');
    const [attackerWash, attacker] = layer.shapes;

    renderer.setCandidateHighlights([drawn[0]], 'target');
    const [targetWash, target] = layer.shapes;

    // Hue, stroke weight and fill density all differ, so the two never rely on
    // color alone to be told apart. (Layer alpha differs too, but that's a
    // tuning constant, not part of the contract.)
    expect(attacker.stroke.color).not.toBe(target.stroke.color);
    expect(target.stroke.width).toBeGreaterThan(attacker.stroke.width);
    expect(targetWash.fill.alpha).toBeGreaterThan(attackerWash.fill.alpha);
  });

  it('defaults to the attacker treatment', () => {
    const { renderer, drawn } = makeRenderer();
    renderer.setCandidateHighlights([drawn[0]]);
    expect(renderer._highlightCandidates.shapes[1].stroke.color).toBe(
      THEMES.dark.candidateAttacker
    );
  });

  it('replaces the previous set rather than accumulating', () => {
    const { renderer, drawn } = makeRenderer();
    const layer = renderer._highlightCandidates;

    renderer.setCandidateHighlights(drawn, 'attacker');
    renderer.setCandidateHighlights([drawn[0]], 'attacker');
    expect(layer.shapes).toHaveLength(2);
  });

  it('hides the layer for an empty set, and warns about unknown territories', () => {
    const { renderer } = makeRenderer();
    const layer = renderer._highlightCandidates;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    renderer.setCandidateHighlights([]);
    expect(layer.visible).toBe(false);
    expect(warn).not.toHaveBeenCalled(); // an empty set is a normal state, not a fault

    /*
     * An id with no traced border means the caller is hinting against a board
     * this renderer isn't showing — a real wiring bug, and one that used to
     * vanish into a `continue`. It still must not throw (this runs inside
     * startTurn), but it says so exactly once, with the ids it dropped.
     */
    renderer.setCandidateHighlights([9998, 9999]);
    expect(layer.visible).toBe(false);
    expect(layer.shapes).toHaveLength(0);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]).toContainEqual([9998, 9999]);

    warn.mockRestore();
  });

  it('rejects arguments that could only be a wiring bug', () => {
    const { renderer, drawn } = makeRenderer();

    // Not an array: silently coercing to [] painted an empty board.
    expect(() => renderer.setCandidateHighlights(null)).toThrow(TypeError);
    expect(() => renderer.setCandidateHighlights(drawn[0])).toThrow(/must be an array/);

    // Not one of the two treatments: silently coercing to 'attacker' painted
    // the wrong hint with no way to notice.
    expect(() => renderer.setCandidateHighlights(drawn, 'targets')).toThrow(TypeError);
    expect(() => renderer.setCandidateHighlights(drawn, undefined)).not.toThrow(); // the default
    expect(() => renderer.setCandidateHighlights(drawn, null)).toThrow(
      /must be 'attacker' or 'target'/
    );
  });

  it('repaints in the new palette when the theme changes', () => {
    const { renderer, drawn } = makeRenderer();
    const layer = renderer._highlightCandidates;

    renderer.setCandidateHighlights([drawn[0]], 'target');
    expect(layer.shapes[1].stroke.color).toBe(THEMES.dark.candidateTarget);

    renderer.setTheme(THEMES.light);
    expect(layer.shapes[1].stroke.color).toBe(THEMES.light.candidateTarget);
    expect(layer.visible).toBe(true);
  });
});

describe('clearing the candidate layer', () => {
  it('clearCandidateHighlights takes it down', () => {
    const { renderer, drawn } = makeRenderer();
    renderer.setCandidateHighlights(drawn, 'attacker');
    renderer.clearCandidateHighlights();
    expect(renderer._highlightCandidates.visible).toBe(false);
    expect(renderer._highlightCandidates.shapes).toHaveLength(0);
  });

  it('clearHighlights takes it down along with the selection and focus rings', () => {
    const { renderer, drawn } = makeRenderer();
    renderer.setCandidateHighlights(drawn, 'attacker');
    renderer.setHighlight('from', drawn[0]);
    renderer.setFocusHighlight(drawn[1]);

    renderer.clearHighlights();

    expect(renderer._highlightCandidates.visible).toBe(false);
    expect(renderer._highlightFrom.visible).toBe(false);
    expect(renderer._highlightTo.visible).toBe(false);
    expect(renderer._highlightFocus.visible).toBe(false);
  });

  /*
   * The mid-game clear. Every seam that ends an attack or re-picks a source runs
   * this one, and the keyboard's focus ring must survive all of them: it is a
   * cursor, not a selection, and it is where the next arrow steps from (#211
   * item 3). Before the split these seams called clearHighlights() and a
   * keyboard player finished every attack with DOM focus on the target and no
   * ring on screen.
   */
  it('clearSelectionHighlights takes the selection and hints down, leaving the focus ring up', () => {
    const { renderer, drawn } = makeRenderer();
    renderer.setCandidateHighlights(drawn, 'attacker');
    renderer.setHighlight('from', drawn[0]);
    renderer.setHighlight('to', drawn[1]);
    renderer.setFocusHighlight(drawn[2]);

    renderer.clearSelectionHighlights();

    expect(renderer._highlightCandidates.visible).toBe(false);
    expect(renderer._highlightCandidates.shapes).toHaveLength(0);
    expect(renderer._highlightFrom.visible).toBe(false);
    expect(renderer._highlightFrom.shapes).toHaveLength(0);
    expect(renderer._highlightTo.visible).toBe(false);
    expect(renderer._highlightTo.shapes).toHaveLength(0);
    // Untouched: still visible AND still holding its drawn outline, so a hidden
    // -but-cleared layer can't pass for a surviving ring.
    expect(renderer._highlightFocus.visible).toBe(true);
    expect(renderer._highlightFocus.shapes).toHaveLength(2);
  });

  it('drops candidates when the map is redrawn (their geometry is stale)', () => {
    const { renderer, drawn } = makeRenderer();
    renderer.setCandidateHighlights(drawn, 'attacker');
    renderer.drawMap(makeBoard());
    expect(renderer._highlightCandidates.visible).toBe(false);

    /*
     * And they must stay dropped. setTheme repaints from _candidateIds, so if
     * drawMap only hid the layer instead of forgetting the ids, the next theme
     * change would resurrect the previous board's outlines over the new one.
     */
    renderer.setTheme(THEMES.light);
    expect(renderer._highlightCandidates.visible).toBe(false);
    expect(renderer._highlightCandidates.shapes).toHaveLength(0);
  });
});

describe('stacking order', () => {
  it('keeps the hint layer beneath every other overlay so the choice stays dominant', () => {
    const { renderer, drawn } = makeRenderer();
    renderer.setCandidateHighlights(drawn, 'attacker');

    const { children } = renderer.container;
    const candidateIndex = children.indexOf(renderer._highlightCandidates);
    expect(candidateIndex).toBeGreaterThanOrEqual(0);
    expect(candidateIndex).toBeLessThan(children.indexOf(renderer._highlightFrom));
    expect(candidateIndex).toBeLessThan(children.indexOf(renderer._highlightTo));
    expect(candidateIndex).toBeLessThan(children.indexOf(renderer._highlightFocus));
    // ...and above the territories themselves.
    expect(candidateIndex).toBeGreaterThan(children.indexOf(renderer._land));
  });

  it('draws the keyboard focus ring over the hints, so the focused territory still stands out', () => {
    const { renderer, drawn } = makeRenderer();
    renderer.setCandidateHighlights(drawn, 'attacker');
    renderer.setFocusHighlight(drawn[0]);

    const { children } = renderer.container;
    expect(children.indexOf(renderer._highlightFocus)).toBeGreaterThan(
      children.indexOf(renderer._highlightCandidates)
    );

    const focusShape = renderer._highlightFocus.shapes[0];
    const hintCore = renderer._highlightCandidates.shapes[1];
    // Heavier stroke and an opaque-ish fill are what separate it from a hint rim.
    expect(focusShape.stroke.width).toBeGreaterThan(hintCore.stroke.width);
    expect(renderer._highlightFocus.alpha).toBeGreaterThan(0.5);
  });
});

/*
 * Board hints and keyboard focus are separate Graphics on purpose: arrowing
 * around the board repaints focus many times a turn, and it must never cost the
 * player the hint set that told them where they could go.
 */
describe('keyboard focus independence', () => {
  it('survives arrowing around the board', () => {
    const { renderer, drawn } = makeRenderer();
    renderer.setCandidateHighlights(drawn, 'attacker');
    const before = renderer._highlightCandidates.shapes.length;

    for (const id of [...drawn, ...drawn, ...drawn]) renderer.setFocusHighlight(id);

    expect(renderer._highlightCandidates.visible).toBe(true);
    expect(renderer._highlightCandidates.shapes).toHaveLength(before);
  });

  it('clearFocusHighlight leaves the hints up', () => {
    const { renderer, drawn } = makeRenderer();
    renderer.setCandidateHighlights(drawn, 'attacker');
    renderer.setFocusHighlight(drawn[0]);

    renderer.clearFocusHighlight();

    expect(renderer._highlightFocus.visible).toBe(false);
    expect(renderer._highlightCandidates.visible).toBe(true);
    expect(renderer._highlightCandidates.shapes).toHaveLength(drawn.length * 2);
  });

  it('clearCandidateHighlights leaves the focus ring up', () => {
    const { renderer, drawn } = makeRenderer();
    renderer.setCandidateHighlights(drawn, 'attacker');
    renderer.setFocusHighlight(drawn[0]);

    renderer.clearCandidateHighlights();

    expect(renderer._highlightCandidates.visible).toBe(false);
    expect(renderer._highlightFocus.visible).toBe(true);
    expect(renderer._highlightFocus.shapes).toHaveLength(2);
  });
});

/*
 * Color-blind mode swaps the PLAYER palette only. The hint colors come from the
 * theme, so they stay put — which is the point: the ring keeps the same meaning
 * in both modes, and its dark halo keeps it a ring rather than a hue.
 */
describe('color-blind mode', () => {
  it('leaves the hint colors alone when the player palette is swapped', () => {
    const { renderer, state, drawn } = makeRenderer();
    renderer.setCandidateHighlights([drawn[0]], 'target');
    const before = renderer._highlightCandidates.shapes[1].stroke.color;

    renderer.setColorBlindMode(true);
    renderer.redrawAll(state);

    expect(renderer._highlightCandidates.visible).toBe(true);
    expect(renderer._highlightCandidates.shapes[1].stroke.color).toBe(before);
    expect(before).toBe(THEMES.dark.candidateTarget);
  });

  it('keeps the halo under the white attacker rim, which is what carries it over a black seat', () => {
    const { renderer, drawn } = makeRenderer();
    renderer.setColorBlindMode(true);
    renderer.setCandidateHighlights([drawn[0]], 'attacker');
    const [halo, core] = renderer._highlightCandidates.shapes;

    // On COLORBLIND_PLAYER_COLORS[7] (black) the halo is invisible, so the
    // bright core has to be the mark — it is drawn second, over the halo.
    expect(core.stroke.color).toBe(THEMES.dark.candidateAttacker);
    expect(core.stroke.width).toBeGreaterThan(0);
    expect(halo.stroke.width).toBeGreaterThan(core.stroke.width);
  });
});

/**
 * Return a copy of `state` with one territory handed to a different owner.
 * Cheap enough to keep the engine out of it: the renderer only reads
 * `areas[id].owner`, and nothing here depends on the move that would have
 * caused the flip being legal.
 */
function withOwner(state, areaId, owner) {
  return { ...state, areas: state.areas.map((a, i) => (i === areaId && a ? { ...a, owner } : a)) };
}

/*
 * #211 item 4. `setFocusHighlight` and `setHighlight` both used to return
 * silently when the id had no traced border — the same store/renderer map
 * mismatch `setCandidateHighlights` has warned about all along. Silence there is
 * worse than on the hint layer: since #213 the focus ring is painted from the
 * focusin mirror, so a swallowed miss leaves the store saying "focused" with
 * nothing on screen — exactly the desync #211 item 3 closed everywhere else.
 */
describe('missing borders on the single-territory overlays', () => {
  // Every test here provokes a warn, so the spy is the fixture rather than six
  // copies of the same three lines — and afterEach restores it even for a test
  // that throws before its inline restore would have run.
  let warn;
  beforeEach(() => {
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    warn.mockRestore();
  });

  it('setFocusHighlight warns, and still leaves the layer down', () => {
    const { renderer } = makeRenderer();

    renderer.setFocusHighlight(9999);

    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain('setFocusHighlight');
    expect(warn.mock.calls[0]).toContain(9999);
    // Warning is all it does: no ring, and above all no throw — this runs from
    // a focus listener, where an exception would take the keyboard down.
    expect(renderer._highlightFocus.visible).toBe(false);
    expect(renderer._highlightFocus.shapes).toHaveLength(0);
  });

  it('says it once per map, not once per keypress', () => {
    const { renderer } = makeRenderer();

    // An arrow burst across a mismatched map is one fault, not twelve. The
    // sibling can afford a line per call because each of its calls is a whole
    // set; this one is called once per hop.
    renderer.setFocusHighlight(9999);
    renderer.setFocusHighlight(9998);
    renderer.setFocusHighlight(9999);

    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('keeps painting real territories after a warned miss', () => {
    const { renderer, drawn } = makeRenderer();

    renderer.setFocusHighlight(9999);
    renderer.setFocusHighlight(drawn[0]);

    expect(renderer._highlightFocus.visible).toBe(true);
    expect(renderer._highlightFocus.shapes).toHaveLength(2);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('setHighlight warns on its own budget, independently of the focus ring', () => {
    const { renderer } = makeRenderer();

    renderer.setFocusHighlight(9999);
    renderer.setHighlight('from', 9999);
    // The record is keyed by the label the caller passes, and setHighlight puts
    // `which` in its own: the message says which ring went missing, and the two
    // get separate budgets as a consequence.
    renderer.setHighlight('to', 9998);

    expect(warn).toHaveBeenCalledTimes(3);
    expect(warn.mock.calls[0][0]).toContain('setFocusHighlight');
    expect(warn.mock.calls[1][0]).toContain("setHighlight('from')");
    expect(warn.mock.calls[2][0]).toContain("setHighlight('to')");
    expect(renderer._highlightFrom.visible).toBe(false);
    expect(renderer._highlightTo.visible).toBe(false);
  });

  it('still spends one budget per ring, not one per call', () => {
    const { renderer } = makeRenderer();

    renderer.setHighlight('from', 9999);
    renderer.setHighlight('from', 9998);

    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('gets a fresh budget when drawMap retraces the borders', () => {
    const { renderer } = makeRenderer();

    renderer.setFocusHighlight(9999);
    renderer.drawMap(makeBoard());
    renderer.setFocusHighlight(9999);

    // A new board is a new chance to be wired against the wrong game, and the
    // flags are reset where `_geometry` is rebuilt so the report isn't spent on
    // the previous map.
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it('counts a border that traced to nothing as missing', () => {
    const { renderer, drawn } = makeRenderer();
    // A trace without a perimeter leaves an empty outline in the geometry cache.
    renderer._geometry[drawn[0]].outline = [];

    renderer.setFocusHighlight(drawn[0]);
    renderer.setHighlight('from', drawn[0]);
    renderer.setCandidateHighlights([drawn[0]]);

    expect(warn).toHaveBeenCalledTimes(3);
    expect(renderer._highlightFocus.visible).toBe(false);
    expect(renderer._highlightFrom.visible).toBe(false);
    expect(renderer._highlightCandidates.visible).toBe(false);
  });

  it('takes the previous ring down on a miss rather than leaving it on the last territory', () => {
    const { renderer, drawn } = makeRenderer();
    renderer.setFocusHighlight(drawn[0]);
    renderer.setHighlight('from', drawn[0]);
    expect(renderer._highlightFocus.visible).toBe(true);
    expect(renderer._highlightFrom.visible).toBe(true);

    // The store now points at the missing territory; a ring still up on the
    // old one is the one desync the focus mirror promises cannot happen.
    renderer.setFocusHighlight(9999);
    renderer.setHighlight('from', 9999);

    expect(renderer._highlightFocus.visible).toBe(false);
    expect(renderer._highlightFocus.shapes).toHaveLength(0);
    expect(renderer._highlightFrom.visible).toBe(false);
    expect(renderer._highlightFrom.shapes).toHaveLength(0);
  });
});

/*
 * The ring is a cursor: it marks where the keyboard is, so it has to outlive the
 * territory under it changing hands (#211 item 3's behaviour decision — a player
 * who presses E leaves focus parked on a territory the AI may then conquer).
 *
 * Nothing enforces this explicitly — it holds because territory repaints draw
 * into `_territoryGfx[id]` and never reach into the overlay layers — so these
 * tests were green the day they were written. They are here as a pin: they fail
 * the moment a repaint path decides to take the ring down (verified by
 * temporarily adding `clearFocusHighlight()` to `redrawTerritory`), which is
 * precisely the regression the item-3 argument was resting on inspection for.
 */
describe('the focus ring across a change of ownership', () => {
  it('survives redrawTerritory on the focused territory', () => {
    const { renderer, state, drawn } = makeRenderer();
    const focused = drawn[0];
    renderer.setFocusHighlight(focused);

    const next = withOwner(state, focused, state.areas[focused].owner === 0 ? 1 : 0);
    renderer.redrawTerritory(focused, next);

    expect(renderer._highlightFocus.visible).toBe(true);
    expect(renderer._highlightFocus.shapes).toHaveLength(2);
  });

  it('survives the updateFromState sweep that follows an AI attack', () => {
    const { renderer, state, drawn } = makeRenderer();
    const focused = drawn[0];
    renderer.setFocusHighlight(focused);

    const next = withOwner(state, focused, state.areas[focused].owner === 0 ? 1 : 0);
    renderer.updateFromState(state, next);

    expect(renderer._highlightFocus.visible).toBe(true);
    expect(renderer._highlightFocus.shapes).toHaveLength(2);
  });
});
describe('attack routes and group inspection', () => {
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
    const { renderer, drawn } = makeRenderer();
    const preview = battle(drawn);
    renderer.setAttackPreview(preview, null, true);
    const routes = renderer._routes;
    const first = routes.shapes;
    expect(first.some(s => s.segments?.length > 1)).toBe(true);
    expect(first.some(s => s.segments?.length === 1 && !s.curve)).toBe(true);
    expect(first.filter(s => s.curve)).toHaveLength(2);
    renderer.clearCandidateHighlights();
    expect(routes.shapes).toBe(first);
    renderer.setAttackPreview(preview, null, false);
    expect(routes.shapes.some(s => s.segments?.length > 1)).toBe(false);
    expect(routes.shapes.filter(s => s.curve)).toHaveLength(2);
    renderer.setScale(0.5, 0.8);
    expect(routes.scale.set).toHaveBeenLastCalledWith(2, 1.25);
    renderer.setAttackPreview(null, null, true);
    expect(routes.shapes).toEqual([]);
  });

  it('bends around close stacks on the side with room, clear of the coast and other pieces', () => {
    const { renderer, drawn } = makeRenderer();
    const preview = { ...battle(drawn), attackerDice: 8, defenderDice: 8 };
    const [from, to, neighbor] = drawn;
    renderer.bounds = { left: 0, top: 0, width: 300, height: 300 };
    renderer.centers = [];
    renderer.centers[from] = { x: 100, y: 100 };
    renderer.centers[to] = { x: 140, y: 100 };
    renderer.centers[neighbor] = { x: 120, y: 60 };
    renderer.setAttackPreview(preview, null, false);
    const arc = () => renderer._routes.shapes.find(s => s.curve);
    expect(arc().curve[1]).toBeGreaterThan(130);
    expect(arc().segments[0][1]).toBeGreaterThan(125);
    renderer.bounds.height = 121;
    renderer.centers[neighbor].y = 145;
    renderer.setAttackPreview(preview, null, false);
    expect(arc().curve[1]).toBeLessThan(70);
    expect(arc().segments[0][1]).toBeLessThan(75);
  });

  it('anchors navigation on the land and moves links up as the towers grow', () => {
    const { renderer, drawn } = makeRenderer();
    const [from, to] = drawn;
    const bases = renderer.centers.slice();
    const group = { ids: [from, to], links: [[from, to]] };
    renderer.setAttackPreview(null, group, true);
    for (const height of [24, 68]) {
      const sizes = [];
      for (const id of group.ids) {
        const base = { x: bases[id].x + 8, y: bases[id].y + 10 };
        const center = { x: base.x, y: base.y - height / 2 };
        sizes[id] = { width: 22, height, base, center };
      }
      renderer.setScale(1, 1, sizes);
      expect(renderer._routes.shapes[0].segments[0]).toEqual([
        sizes[from].center.x,
        sizes[from].center.y,
        sizes[to].center.x,
        sizes[to].center.y,
      ]);
      for (const id of group.ids) {
        expect(renderer.centers[id]).toEqual(sizes[id].base);
        expect(renderer._geometry[id].center).toEqual(bases[id]);
      }
    }
  });

  it('routes the same pending attack around the new pieces after a style change', () => {
    const { renderer, drawn } = makeRenderer();
    const preview = battle(drawn);
    const [from, to] = drawn;
    renderer.centers = [];
    renderer.bounds = { left: 0, top: 0, width: 300, height: 300 };
    renderer.centers[from] = { x: 100, y: 140 };
    renderer.centers[to] = { x: 161, y: 140 };
    const sizes = (width, height) => {
      const result = [];
      result[from] = result[to] = { width, height };
      return result;
    };
    renderer.setScale(1, 1, sizes(25, 25));
    renderer.setAttackPreview(preview, null, false);
    const head = () => renderer._routes.shapes.at(-1).points;
    expect(Math.abs(head()[1] - 140)).toBeLessThan(5);
    renderer.setScale(1, 1, sizes(42, 73));
    // Both columns reach 36.5px above and below the line of attack.
    expect(Math.abs(head()[1] - 140)).toBeGreaterThan(36.5);
    expect(renderer._preview).toBe(preview);
  });

  it('keeps the arrowhead out of a third stack at the edge of the map', () => {
    const { renderer, drawn } = makeRenderer();
    const [from, to, neighbor] = drawn;
    renderer.centers = [];
    renderer.bounds = { left: 0, top: 0, width: 600, height: 345 };
    const sizes = [];
    for (const [id, x, y, width, height] of [
      [from, 405, 20, 34, 55],
      [to, 243, 20, 23, 55],
      [neighbor, 270, 48, 24, 41],
    ]) {
      renderer.centers[id] = { x, y };
      sizes[id] = { width, height };
    }
    renderer.setScale(1, 1, sizes);
    renderer.setAttackPreview(battle(drawn), null, false);
    const head = renderer._routes.shapes.at(-1).points;
    for (let i = 0; i < head.length; i += 2) {
      expect(head[i + 1]).toBeGreaterThan(0);
      expect(head[i] > 282 || head[i + 1] < 27.5).toBe(true);
    }
  });

  it('focuses only one connected group, even when preview links were switched off', () => {
    const { renderer, drawn } = makeRenderer();
    const [a, b, c] = drawn;
    const preview = battle(drawn);
    const group = { ids: [a, c], links: [[a, c]] };
    renderer.setAttackPreview(preview, group, false);
    expect(renderer._territoryGfx[a].alpha).toBe(1);
    expect(renderer._territoryGfx[b].alpha).toBeLessThan(1);
    expect(renderer._territoryGfx[c].alpha).toBe(1);
    expect(renderer._routes.shapes.length).toBeGreaterThan(0);
    expect(renderer._routes.shapes.some(s => s.curve)).toBe(false);
    renderer.setAttackPreview(preview, null, false);
    expect(renderer._territoryGfx[b].alpha).toBe(1);
    expect(renderer._routes.shapes.some(s => s.curve)).toBe(true);
  });

  it('keeps the arrow above both selection outlines and repaints them together on theme changes', () => {
    const {
      renderer,
      drawn: [a, b],
    } = makeRenderer();
    const children = renderer.container.children;
    renderer.setHighlight('from', a);
    renderer.setHighlight('to', b);
    renderer.setTheme(THEMES.light);
    expect(renderer._highlightFrom.shapes.at(-1).stroke.color).toBe(THEMES.light.highlightFrom);
    expect(renderer._highlightTo.shapes.at(-1).stroke.color).toBe(THEMES.light.highlightColor);
    for (const ring of [renderer._highlightFrom, renderer._highlightTo]) {
      expect(children.indexOf(renderer._routes)).toBeGreaterThan(children.indexOf(ring));
    }
  });

  it('allows every drawn piece center to select the matching territory and treats the outside as water', () => {
    const { renderer } = makeRenderer();
    for (const [id, center] of renderer.centers.entries()) {
      if (center) expect(renderer.hitTest(center.x, center.y)).toBe(id);
    }
    expect(renderer.hitTest(-1, 0)).toBe(0);
    expect(renderer.hitTest(2, 0)).toBe(0);
    expect(renderer.hitTest(13, -8)).toBe(0);
    expect(renderer.hitTest(560, 120)).toBe(0);
  });
});
