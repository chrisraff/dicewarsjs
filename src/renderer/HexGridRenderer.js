import { Container, Graphics } from 'pixi.js';
import { buildGeometry, boardBounds, cellAt, computeMapLayout } from './boardGeometry.js';
import { createLandPaint, paintHint, paintSelection, paintRoutes } from './boardArt.js';
import { THEMES } from './themes.js';
import { PLAYER_COLORS, COLORBLIND_PLAYER_COLORS } from './constants.js';

function hide(layer) {
  layer.clear();
  layer.visible = false;
}

export class HexGridRenderer {
  constructor(parent) {
    this.container = parent.addChild(new Container());
    this._territoryGfx = [];
    this._landPaint = createLandPaint();
    this._coast = this.container.addChild(new Graphics());
    this._coast.y = 6;
    // A separate render group keeps moving stacks and hints from uploading the land again.
    this._land = this.container.addChild(new Container({ isRenderGroup: true }));
    this._reinforcements = this.container.addChild(new Graphics());
    this._cancelReinforcements = null;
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

    // Hints sit below keyboard focus, selection, links and dice.
    const overlay = () => {
      const gfx = this.container.addChild(new Graphics());
      gfx.visible = false;
      return gfx;
    };
    this._highlightCandidates = overlay();
    this._highlightFocus = overlay();
    this._highlightFrom = overlay();
    this._highlightTo = overlay();
    this._routes = this.container.addChild(new Graphics());
    this._lastState = null;
    this._colorBlindMode = false;
    this._missingBorderWarned = new Set();
    this._candidateIds = [];
    this._candidateKind = 'attacker';
  }

  getPlayerColor(owner) {
    const palette = this._colorBlindMode ? COLORBLIND_PLAYER_COLORS : PLAYER_COLORS;
    return owner >= 0 ? palette[owner % palette.length] : 0x888888;
  }

  setTheme(theme) {
    if (theme === this._theme) return;
    this._theme = theme;
    this.redrawAll();
    this._redrawCandidates();
    if (this._fromId) this.setHighlight('from', this._fromId);
    if (this._toId) this.setHighlight('to', this._toId);
  }

  setColorBlindMode(enabled) {
    if (enabled === this._colorBlindMode) return;
    this._colorBlindMode = enabled;
    this.redrawAll();
  }

  redrawAll() {
    if (this._lastState) this.updateFromState(null, this._lastState);
  }

  drawMap(state) {
    this._lastState = state;
    const { grid, areas } = state;
    const { geometry, cellToArea } = buildGeometry(state);
    this._cellToArea = cellToArea;

    // The render group and coast outlive each map. Release the old land
    // geometry while retaining the paint textures shared across games.
    for (const gfx of this._land.removeChildren()) gfx.destroy({ context: true });
    this._coast.clear();
    this._territoryGfx = new Array(areas.length).fill(null);
    this._missingBorderWarned.clear();
    this._cancelReinforcements?.();
    this.clearSelectionHighlights();
    this.setAttackPreview(null, null, true);
    this._geometry = geometry;
    this.centers = geometry.map(shape => shape.center);
    this._pieceSizes = [];

    for (let a = 1; a < areas.length; a++) {
      const shape = geometry[a];
      if (!shape) continue;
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
      this.redrawTerritory(a, state);
    }
    for (let id = areas.length - 1; id > 0; id--) {
      const land = this._territoryGfx[id];
      if (land) this._land.addChild(land);
    }
    this.bounds = boardBounds(geometry);

    const layout = computeMapLayout(grid);
    this.container.scale.set(layout.scale);
    this.container.x = layout.x;
    this.container.y = layout.y;
  }

  redrawTerritory(areaId, state) {
    const gfx = this._territoryGfx[areaId];
    if (!gfx) return;

    const area = state.areas[areaId];
    this._landPaint.paint(
      gfx,
      this._geometry[areaId].outline,
      this._theme.borderColor,
      this.getPlayerColor(area.owner),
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
      if (prevState?.areas[a]?.owner !== nextState.areas[a].owner) {
        this.redrawTerritory(a, nextState);
      }
    }
  }

  // Warn once per overlay per map, even under keyboard auto-repeat.
  _warnMissingBorder(label, areaId) {
    if (this._missingBorderWarned.has(label)) return;
    this._missingBorderWarned.add(label);
    console.warn(
      `[HexGridRenderer] ${label}: no border for area`,
      areaId,
      '— renderer map may not match the store game'
    );
  }

  setHighlight(which, areaId) {
    if (which === 'from') this._fromId = areaId;
    else this._toId = areaId;
    const gfx = which === 'from' ? this._highlightFrom : this._highlightTo;
    const outline = this._geometry[areaId]?.outline;
    if (!outline?.length) {
      this._warnMissingBorder(`setHighlight('${which}')`, areaId);
      return hide(gfx);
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

  clearCandidateHighlights() {
    this._candidateIds = [];
    hide(this._highlightCandidates);
  }

  _redrawCandidates() {
    const gfx = this._highlightCandidates;
    hide(gfx);
    if (!this._candidateIds.length) return;
    const isTarget = this._candidateKind === 'target';
    const skipped = [];
    for (const id of this._candidateIds) {
      const outline = this._geometry[id]?.outline;
      if (!outline?.length) {
        skipped.push(id);
        continue;
      }
      paintHint(gfx, outline, this._theme, isTarget);
    }

    if (skipped.length > 0) {
      console.warn(
        '[HexGridRenderer] setCandidateHighlights: no border for area ids',
        skipped,
        '— renderer map may not match the store game'
      );
    }

    gfx.alpha = isTarget ? 1 : 0.85;
    gfx.visible = skipped.length < this._candidateIds.length;
  }

  clearFocusHighlight() {
    hide(this._highlightFocus);
  }

  // A mid-turn clear preserves keyboard focus and store-controlled preview links.
  clearSelectionHighlights() {
    this.clearCandidateHighlights();
    this._fromId = null;
    this._toId = null;
    hide(this._highlightFrom);
    hide(this._highlightTo);
  }

  // Only use when leaving play and clearing focusedAreaId in the same transition.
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

  destroy() {
    this._cancelReinforcements?.();
    this.container.destroy({ children: true, context: true });
    this._landPaint.destroy();
  }
}
