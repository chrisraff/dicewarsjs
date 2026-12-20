/**
 * Hex Grid Renderer
 *
 * Shares each territory's contour between the coast, land, and overlays.
 * The board keeps the engine's cell coordinates for input and navigation.
 *
 * @module renderer/HexGridRenderer
 */

import { Container, Graphics } from 'pixi.js';
import { traceBorder, buildCellToArea } from './territoryBorder.js';
import { territoryGeometry, boardBounds, cellAt } from './boardGeometry.js';
import { createLandPaint, paintHint, paintSelection, paintRoutes } from './boardArt.js';
import { THEMES } from './themes.js';
import {
  PLAYER_COLORS,
  COLORBLIND_PLAYER_COLORS,
  CELL_WIDTH,
  CELL_HEIGHT,
  BASE_WIDTH,
  BASE_HEIGHT,
  HUD_BAR_HEIGHT,
  MAP_TOP_MARGIN,
} from './constants.js';

/**
 * Center the grid inside the fixed base canvas. That is the whole layout where
 * no map slot is set (the bot hubs' attract board and the game-over backdrop).
 * Map preview, replays and live play keep it, and fitBoard additionally fits
 * the visible land to their map slot.
 *
 * Grids that would overflow the canvas (e.g. the Large preset, 36×40 → 972px
 * wide vs. BASE_WIDTH 840) are scaled down uniformly so they never clip; grids
 * that already fit (Small, Medium) return scale === 1 and the original column
 * positions. Pure function — exported for unit testing.
 *
 * @param {number} gridWidth  - Grid width in cells
 * @param {number} gridHeight - Grid height in cells
 * @returns {{ scale: number, x: number, y: number }}
 */
export function computeMapLayout(gridWidth, gridHeight) {
  const mapPixelWidth = gridWidth * CELL_WIDTH;
  const mapPixelHeight = gridHeight * CELL_HEIGHT;
  // Odd rows are shifted half a cell right, so the real content is wider.
  const contentWidth = mapPixelWidth + CELL_WIDTH / 2;
  const availHeight = BASE_HEIGHT - MAP_TOP_MARGIN - HUD_BAR_HEIGHT;
  const scale = Math.min(1, BASE_WIDTH / contentWidth, availHeight / mapPixelHeight);
  // Center horizontally (matching the original offset when scale === 1).
  const x = (BASE_WIDTH - mapPixelWidth * scale) / 2 - (CELL_WIDTH / 4) * scale;
  /*
   * Center vertically in the band between MAP_TOP_MARGIN and the HUD strip.
   * Top-anchoring at MAP_TOP_MARGIN piled all the slack below the map, which
   * left the top row (and its dice towers) under the fixed mode rail on the
   * hub screens. scale caps at availHeight/mapPixelHeight, so y never rises
   * above MAP_TOP_MARGIN.
   */
  const y = MAP_TOP_MARGIN + (availHeight - mapPixelHeight * scale) / 2;
  return { scale, x, y };
}

/**
 * Precompute pixel positions for every cell in the grid.
 *
 * @param {number} width  - Grid width in cells
 * @param {number} height - Grid height in cells
 * @returns {{ x: Float64Array, y: Float64Array }}
 */
export function computeCellPositions(width, height) {
  const count = width * height;
  const x = new Float64Array(count);
  const y = new Float64Array(count);
  let c = 0;
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      x[c] = col * CELL_WIDTH + (row % 2 ? CELL_WIDTH / 2 : 0);
      y[c] = row * CELL_HEIGHT;
      c++;
    }
  }
  return { x, y };
}

export class HexGridRenderer {
  /**
   * @param {Container} parent - Parent container to add the map into
   */
  constructor(parent) {
    /** @type {Container} */
    this.container = new Container();
    parent.addChild(this.container);

    /** @type {Graphics[]} Territory Graphics indexed by areaId */
    this._territoryGfx = [];

    this._landPaint = createLandPaint();
    this._coast = new Graphics();
    this._coast.y = 6;
    this.container.addChild(this._coast);
    // Keep the land batch independent so a moving stack, hint, or screen
    // shake never needs to upload all the territory vertices again.
    this._land = new Container({ isRenderGroup: true });
    this.container.addChild(this._land);
    this._reinforcements = new Graphics();
    this.container.addChild(this._reinforcements);
    this._cancelReinforcements = null;
    /** @type {ReturnType<typeof territoryGeometry>[]} Cached contours and stack positions by area. */
    this._geometry = [];
    this.centers = [];
    this.bounds = null;
    this._theme = THEMES.dark;
    this._scaleX = 1;
    this._scaleY = 1;
    this._pieceSizes = [];
    this._preview = null;
    this._group = null;
    this._showConnections = true;

    // Hints are below keyboard focus, selection, links, and dice.
    /** @type {Graphics} Board-hint overlay for attack candidates */
    this._highlightCandidates = new Graphics();
    this._highlightCandidates.visible = false;
    this.container.addChild(this._highlightCandidates);

    /** @type {Graphics} Focus highlight for keyboard navigation */
    this._highlightFocus = new Graphics();
    this._highlightFocus.visible = false;
    this.container.addChild(this._highlightFocus);

    /** @type {Graphics} Highlight overlay for selectedFrom */
    this._highlightFrom = new Graphics();
    this._highlightFrom.visible = false;
    this.container.addChild(this._highlightFrom);

    /** @type {Graphics} Highlight overlay for selectedTo */
    this._highlightTo = new Graphics();
    this._highlightTo.visible = false;
    this.container.addChild(this._highlightTo);

    // Keep the arrow and pieces above the outlines, including on tiny islands.
    this._routes = new Graphics();
    this.container.addChild(this._routes);

    /** @type {{ x: Float64Array, y: Float64Array } | null} */
    this._cellPos = null;

    /** @type {number[] | null} cellIndex → areaId */
    this._cellToArea = null;

    /** @type {import('../engine/types.js').GameState | null} */
    this._lastState = null;

    this._colorBlindMode = false;

    /** @type {Set<string>} Overlays that already reported a missing border on this map. */
    this._missingBorderWarned = new Set();

    /** @type {number[]} Territories currently marked by the board-hint layer */
    this._candidateIds = [];
    /** @type {'attacker' | 'target'} Treatment the board-hint layer is painting */
    this._candidateKind = 'attacker';
  }

  /**
   * Get the player color for a given owner index, respecting color-blind mode.
   * @param {number} owner
   * @returns {number}
   */
  _getPlayerColor(owner) {
    const palette = this._colorBlindMode ? COLORBLIND_PLAYER_COLORS : PLAYER_COLORS;
    return owner >= 0 ? palette[owner % palette.length] : 0x888888;
  }

  setTheme(theme) {
    this._theme = theme;
    this._redrawCandidates();
    if (this._fromId) this.setHighlight('from', this._fromId);
    if (this._toId) this.setHighlight('to', this._toId);
  }

  setColorBlindMode(enabled) {
    this._colorBlindMode = enabled;
  }

  /**
   * Redraw all territories using the current theme and palette.
   */
  redrawAll() {
    if (!this._lastState) return;
    const { areas } = this._lastState;
    for (let a = 1; a < areas.length; a++) {
      this.redrawTerritory(a, this._lastState);
    }
  }

  /**
   * Replace the displayed map at game start, on a reroll or on replay load.
   * Ownership changes reuse the same contours and Graphics.
   *
   * @param {import('../engine/types.js').GameState} state
   */
  drawMap(state) {
    this._lastState = state;
    const { grid, areas } = state;

    // Compute cell pixel positions
    this._cellPos = computeCellPositions(grid.width, grid.height);

    // Build cellToArea lookup
    this._cellToArea = buildCellToArea(areas, grid.cellCount);

    // The render group and coast outlive each map. Release the old land
    // geometry while retaining the paint textures shared across games.
    for (const gfx of this._land.removeChildren()) gfx.destroy({ context: true });
    this._coast.clear();
    this._territoryGfx = new Array(areas.length).fill(null);
    this._missingBorderWarned.clear();
    this._cancelReinforcements?.();
    this.clearSelectionHighlights();
    this.setAttackPreview(null, null, true);
    this._geometry = new Array(areas.length);
    this.centers = new Array(areas.length);
    this._pieceSizes = [];

    for (let a = 1; a < areas.length; a++) {
      const area = areas[a];
      if (!area || area.size === 0) continue;
      const border = traceBorder(area.cells, this._cellToArea, grid.adjacency, a);
      const shape = territoryGeometry(area, border, this._cellPos);
      this._geometry[a] = shape;
      this.centers[a] = shape.center;
      if (!shape.outline.length) {
        this._warnMissingBorder('drawMap', a);
        continue;
      }
      this._coast
        .poly(shape.outline)
        .fill(0x181635)
        .stroke({ color: 0x12112c, width: 8, join: 'round' });
      const gfx = new Graphics();
      // The layered polygons exceed Pixi's automatic batching threshold.
      // Draw them together and preserve the shared border order.
      gfx.context.batchMode = 'batch';
      this._territoryGfx[a] = gfx;
      this._land.addChildAt(gfx, 0);
      this.redrawTerritory(a, state);
    }
    this.bounds = boardBounds(this._geometry);

    const layout = computeMapLayout(grid.width, grid.height);
    this.container.scale.set(layout.scale);
    this.container.x = layout.x;
    this.container.y = layout.y;
  }

  /**
   * Redraw a single territory (e.g. after ownership changes).
   *
   * @param {number} areaId
   * @param {import('../engine/types.js').GameState} state
   */
  redrawTerritory(areaId, state) {
    this._lastState = state;
    const gfx = this._territoryGfx[areaId];
    if (!gfx) return;

    const area = state.areas[areaId];
    this._landPaint.paint(
      gfx,
      this._geometry[areaId].outline,
      this._theme.borderColor,
      this._getPlayerColor(area.owner),
      this._colorBlindMode ? null : area.owner
    );
  }

  setAttackPreview(preview, group, showConnections) {
    if (this._group !== group) {
      const members = group && new Set(group.ids);
      for (let id = 1; id < this._territoryGfx.length; id++) {
        const land = this._territoryGfx[id];
        if (land) land.alpha = !members || members.has(id) ? 1 : 0.45;
      }
    }
    this._group = group;
    this._preview = preview;
    this._showConnections = showConnections;
    paintRoutes(
      this._routes,
      {
        centers: this.centers,
        bounds: this.bounds,
        scaleX: this._scaleX,
        scaleY: this._scaleY,
        sizes: this._pieceSizes,
      },
      preview,
      group,
      showConnections
    );
  }

  /** Final CSS sizes may change even at the same zoom, e.g. switching dice styles. */
  setScale(x, y, sizes = []) {
    this._scaleX = x;
    this._scaleY = y;
    this._pieceSizes = sizes;
    // Navigation and particle effects follow the base, which stays on land.
    sizes.forEach((piece, id) => {
      if (piece?.base) this.centers[id] = piece.base;
    });
    if (this._preview || this._group) {
      this.setAttackPreview(this._preview, this._group, this._showConnections);
    }
  }

  updateFromState(prevState, nextState) {
    this._lastState = nextState;
    for (let a = 1; a < nextState.areas.length; a++) {
      if (!prevState.areas[a] || prevState.areas[a].owner !== nextState.areas[a].owner) {
        this.redrawTerritory(a, nextState);
      }
    }
  }

  /**
   * A missing or empty perimeter can mean the renderer and store have different
   * maps. Hide the invalid ring and warn once per overlay per map so an arrow
   * key burst keeps the original error visible (#211).
   *
   * Include the selection side in its label so both rings can report a miss.
   *
   * @param {string} label - Identifies the calling site, for the message
   * @param {number} areaId - The id with no border
   */
  _warnMissingBorder(label, areaId) {
    if (this._missingBorderWarned.has(label)) return;
    this._missingBorderWarned.add(label);
    console.warn(
      `[HexGridRenderer] ${label}: no border for area`,
      areaId,
      '— renderer map may not match the store game'
    );
  }

  /**
   * Show a selection highlight on a territory.
   *
   * @param {'from' | 'to'} which
   * @param {number} areaId
   */
  setHighlight(which, areaId) {
    if (which === 'from') this._fromId = areaId;
    else this._toId = areaId;
    const gfx = which === 'from' ? this._highlightFrom : this._highlightTo;
    const outline = this._geometry[areaId]?.outline;
    if (!outline?.length) {
      this._warnMissingBorder(`setHighlight('${which}')`, areaId);
      gfx.visible = false;
      gfx.clear();
      return;
    }

    gfx.visible = true;
    paintSelection(
      gfx,
      outline,
      which === 'from' ? this._theme.highlightFrom : this._theme.highlightColor
    );
  }

  setFocusHighlight(areaId) {
    const points = this._geometry[areaId]?.outline;
    if (!points?.length) {
      this._warnMissingBorder('setFocusHighlight', areaId);
      this.clearFocusHighlight();
      return;
    }
    this._highlightFocus.visible = true;
    this._highlightFocus.clear();
    this._highlightFocus
      .poly(points)
      .fill({ color: 0x16152f, alpha: 0.22 })
      .stroke({ color: 0x17142f, width: 12, join: 'round' });
    this._highlightFocus.poly(points).stroke({ color: 0xffffff, width: 9.5, join: 'round' });
  }

  /**
   * Board hints: outline a set of territories as "you can act on these right
   * now". Replaces whatever the layer held before — one call paints the whole
   * set.
   *
   * Attacker and target hints differ in color, dash length and line weight.
   * The solid selection ring stays visible above both.
   *
   * Both arguments are programmer-supplied, not runtime data, so a bad one is a
   * wiring bug and throws. Coercing them instead would paint the wrong
   * treatment (or nothing) with no way to notice.
   *
   * @param {number[]} areaIds - Territories to mark (empty clears the layer)
   * @param {'attacker' | 'target'} [kind='attacker']
   * @throws {TypeError} if `areaIds` is not an array or `kind` is not one of the two treatments
   */
  setCandidateHighlights(areaIds, kind = 'attacker') {
    if (!Array.isArray(areaIds)) {
      throw new TypeError(
        `setCandidateHighlights: areaIds must be an array, got ${typeof areaIds}`
      );
    }
    if (kind !== 'attacker' && kind !== 'target') {
      throw new TypeError(
        `setCandidateHighlights: kind must be 'attacker' or 'target', got ${JSON.stringify(kind)}`
      );
    }
    this._candidateIds = [...areaIds];
    this._candidateKind = kind;
    this._redrawCandidates();
  }

  /** Clear the board-hint layer. Leaves the selection and focus rings alone. */
  clearCandidateHighlights() {
    this._candidateIds = [];
    this._highlightCandidates.visible = false;
    this._highlightCandidates.clear();
  }

  /**
   * Repaint the board-hint layer from `_candidateIds`. Its only two callers are
   * `setCandidateHighlights` (the set changed) and `setTheme` (the colors did) —
   * territory redraws never touch this Graphics, so they need no hook here.
   */
  _redrawCandidates() {
    const gfx = this._highlightCandidates;
    gfx.clear();

    const ids = this._candidateIds;
    if (ids.length === 0) {
      gfx.visible = false;
      return;
    }

    const isTarget = this._candidateKind === 'target';
    let drew = false;
    const skipped = [];
    for (const id of ids) {
      const outline = this._geometry[id]?.outline;
      if (!outline?.length) {
        skipped.push(id);
        continue;
      }
      paintHint(gfx, outline, this._theme, isTarget);
      drew = true;
    }

    /*
     * An id with no traced border means the caller is hinting against a board
     * this renderer isn't showing. Warn once for the whole set rather than
     * throwing: this runs inside startTurn, and taking the turn down over a
     * cosmetic layer would be far worse than a missing outline.
     */
    if (skipped.length > 0) {
      console.warn(
        '[HexGridRenderer] setCandidateHighlights: no border for area ids',
        skipped,
        '— renderer map may not match the store game'
      );
    }

    gfx.alpha = isTarget ? 1 : 0.85;
    gfx.visible = drew;
  }

  /** Clear the keyboard focus highlight. Leaves the board hints alone. */
  clearFocusHighlight() {
    this._highlightFocus.visible = false;
    this._highlightFocus.clear();
  }

  /**
   * Clear the selection rings and hints while preserving the keyboard cursor.
   * The store controls the forecast and group links independently.
   */
  clearSelectionHighlights() {
    this.clearCandidateHighlights();
    this._fromId = null;
    this._toId = null;
    this._highlightFrom.visible = false;
    this._highlightFrom.clear();
    this._highlightTo.visible = false;
    this._highlightTo.clear();
  }

  /**
   * Clear every overlay, keyboard focus included. Reserved for the seams that
   * leave the playing screen and null the store's `focusedAreaId` in the same
   * breath (quit to title, the end-turn error bounce); anywhere else use
   * clearSelectionHighlights() (#211).
   */
  clearHighlights() {
    this._cancelReinforcements?.();
    this.setAttackPreview(null, null, true);
    this.clearFocusHighlight();
    this.clearSelectionHighlights();
  }

  hitTest(localX, localY) {
    if (!this._lastState) return 0;
    const cell = cellAt(localX, localY, this._lastState.grid);
    return this._cellToArea[cell] ?? 0;
  }

  /** Dispose of all graphics. */
  destroy() {
    this._cancelReinforcements?.();
    this.container.destroy({ children: true, context: true });
    this._landPaint.destroy();
  }
}
