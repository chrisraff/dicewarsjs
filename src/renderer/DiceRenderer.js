/**
 * Each distinct piece is painted once at high resolution. Changing a count
 * swaps one sprite's texture without retessellating the board.
 */
import { Container, Sprite, Texture } from 'pixi.js';
import { MAX_DICE } from '../engine/constants.js';
import { CELL_HEIGHT, CELL_WIDTH } from './constants.js';
import { computeCellPositions } from './HexGridRenderer.js';
import { SHEET_COLUMNS, STACK_BOX, sheetURL, stackArt } from './stackArt.js';
import { COLUMN_LIMIT, MIN_STACK_WIDTH, planNumbers, planStacks } from './stackLayout.js';

const RESOLUTION = 2.5;
// A failed sheet request is retried on a later draw, after a growing pause,
// so one network blip doesn't leave the board on numbers for the session.
const SHEET_ATTEMPTS = 3;
const SHEET_RETRY_MS = 2000;
const ANCHOR = { x: -STACK_BOX.x / STACK_BOX.width, y: -STACK_BOX.y / STACK_BOX.height };
const hasDice = area => area?.size > 0 && area.owner >= 0 && area.dice > 0;

function paint(canvas, art, count, sheet, fontReady) {
  const ctx = canvas.getContext('2d');
  const { x: left, y: top, width, height } = STACK_BOX;
  ctx.setTransform(RESOLUTION, 0, 0, RESOLUTION, -left * RESOLUTION, -top * RESOLUTION);
  ctx.clearRect(left, top, width, height);
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = 'rgba(25, 8, 52, 0.32)';
  ctx.beginPath();
  for (const { x, y, rx, ry } of art.shadows) {
    ctx.moveTo(x + rx, y);
    ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  }
  ctx.fill();
  if (art.badge) {
    ctx.beginPath();
    ctx.arc(0, 0, 17, 0, Math.PI * 2);
    ctx.fillStyle = art.badge.fill;
    ctx.strokeStyle = art.badge.stroke;
    ctx.lineWidth = 3;
    ctx.fill();
    ctx.stroke();
  } else {
    const tile = sheet.naturalWidth / SHEET_COLUMNS;
    const { col, row, size } = art;
    for (const { x, y } of art.tiles) {
      ctx.drawImage(
        sheet,
        col * tile,
        row * tile,
        tile,
        tile,
        x - size / 2,
        y - size / 2,
        size,
        size
      );
    }
  }
  const { label } = art;
  if (!label) return;
  ctx.transform(1, label.slope, 0, 1, label.x, label.y);
  ctx.font = fontReady ? `${label.size}px "Lilita One"` : `bold ${label.size}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 2.7;
  ctx.fillStyle = label.fill;
  ctx.strokeStyle = label.stroke;
  ctx.strokeText(String(count), 0, 0);
  ctx.fillText(String(count), 0, 0);
}

export class DiceRenderer {
  constructor(parent, onLayout) {
    this.container = new Container();
    this.container.sortableChildren = true;
    parent.addChild(this.container);
    this._pieces = new Map();
    this._onLayout = onLayout;
    this._bounds = null;
    this._geometry = null;
    this._plan = null;
    this._textures = new Map();
    this._silhouettes = new Map();
    this._displayMode = 'dice';
    this._compact = false;
    this._colorBlindMode = false;
    this._group = null;
    this._scaleX = 1;
    this._scaleY = 1;
    this._fontReady = false;
    this._sheet = null;
    this._sheetFailures = 0;
    this._sheetRetryAt = 0;

    // A late font upgrades just the numbered textures, in place.
    if (typeof document !== 'undefined' && document.fonts?.load) {
      document.fonts.load('25px "Lilita One"', '12345678').then(
        faces => {
          if (!faces.length) return;
          this._fontReady = true;
          for (const { texture, art, count } of this._textures.values()) {
            if (!art.label) continue;
            paint(texture.source.resource, art, count, this._sheet, true);
            texture.source.update();
          }
        },
        error => console.warn('[DiceRenderer] Using the system font for dice counts.', error)
      );
    }
  }

  setColorBlindMode(enabled) {
    this._colorBlindMode = enabled;
  }

  setDiceDisplayMode(mode) {
    const next = ['stacks', 'angled', 'face-on', 'number'].includes(mode) ? mode : 'dice';
    if (next !== this._displayMode) this._plan = null;
    this._displayMode = next;
  }

  // Delay the request until the first visible map. Plain counts work immediately
  // and stay playable if the image fails to load.
  _loadSheet() {
    const sheet = new Image();
    this._sheet = sheet;
    sheet.onload = () => {
      this._plan = null;
      this._layout();
    };
    sheet.onerror = () => {
      // Drop the broken image so a later _layout can request a fresh one.
      sheet.onload = null;
      sheet.onerror = null;
      this._sheet = null;
      this._sheetFailures++;
      this._sheetRetryAt = Date.now() + SHEET_RETRY_MS * this._sheetFailures;
      const retry = this._sheetFailures < SHEET_ATTEMPTS ? ' Will retry.' : '';
      console.warn(`[DiceRenderer] Could not load dice artwork. Using numbers.${retry}`);
    };
    sheet.src = sheetURL;
  }

  _wantsSheet() {
    return !this._sheet && this._sheetFailures < SHEET_ATTEMPTS && Date.now() >= this._sheetRetryAt;
  }

  setGroup(ids) {
    if (!ids && !this._group) return;
    this._group = ids ? new Set(ids) : null;
    for (const [id, { sprite }] of this._pieces) {
      sprite.alpha = this._group && !this._group.has(id) ? 0.46 : 1;
    }
  }

  /** Choose the view from the CSS map slot, independent of zoom or pixel density. */
  setScale(x, y = x, viewport, bounds = this._bounds) {
    if (x <= 0 || y <= 0) return;
    const compact = Boolean(viewport && (viewport.width < 560 || viewport.height < 340));
    if (
      x === this._scaleX &&
      y === this._scaleY &&
      compact === this._compact &&
      bounds === this._bounds
    ) {
      return;
    }
    const newMap = this._bounds !== bounds;
    this._scaleX = x;
    this._scaleY = y;
    this._compact = compact;
    this._bounds = bounds;
    this._plan = null;
    // drawMap installs the new transform before drawing its first position.
    if (!newMap) this._layout();
  }

  /**
   * Hit the actual dice before the land underneath. Ignore shadows and
   * transparent padding, including the gap beside a partial second column.
   */
  hitTest(x, y) {
    for (const [id, { sprite, shape }] of this._pieces) {
      const px = Math.floor(((x - sprite.x) / sprite.scale.x - STACK_BOX.x) * RESOLUTION);
      const py = Math.floor(((y - sprite.y) / sprite.scale.y - STACK_BOX.y) * RESOLUTION);
      const canvas = sprite.texture.source.resource;
      if (px < 0 || py < 0 || px >= canvas.width || py >= canvas.height) continue;
      let alpha = this._silhouettes.get(shape);
      if (!alpha) {
        // Read back each shape only on first contact, never in the render loop.
        const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
        alpha = new Uint8Array(canvas.width * canvas.height);
        for (let i = 0; i < alpha.length; i++) alpha[i] = data[i * 4 + 3];
        this._silhouettes.set(shape, alpha);
      }
      if (alpha[py * canvas.width + px] >= 128) return id;
    }
    return 0;
  }

  _texture(owner, count, mode, index) {
    const shape = index * MAX_DICE + count;
    const key = shape * SHEET_COLUMNS + (owner % SHEET_COLUMNS);
    const cached = this._textures.get(key);
    if (cached) return cached;
    const art = stackArt(count, owner, this._colorBlindMode, mode, index);
    const canvas = document.createElement('canvas');
    canvas.width = STACK_BOX.width * RESOLUTION;
    canvas.height = STACK_BOX.height * RESOLUTION;
    paint(canvas, art, count, this._sheet, this._fontReady);
    // Skip Pixi's global cache. Each seat, count and column arrangement
    // shares one texture until a style or palette change.
    const texture = Texture.from(
      {
        resource: canvas,
        resolution: RESOLUTION,
        autoGenerateMipmaps: true,
        mipmapFilter: 'nearest',
      },
      true
    );
    const entry = { texture, art, count, shape };
    this._textures.set(key, entry);
    return entry;
  }

  _clearTextures() {
    for (const { texture } of this._textures.values()) texture.destroy(true);
    this._textures.clear();
    this._silhouettes.clear();
  }

  drawAll({ areas, grid }, geometry) {
    let positions;
    let changed = this._geometry !== geometry;
    if (changed) {
      this._geometry = geometry;
      this._plan = null;
    }
    for (const [id, { sprite }] of this._pieces) {
      if (!hasDice(areas[id])) {
        sprite.destroy();
        this._pieces.delete(id);
        changed = true;
      }
    }
    for (let id = 1; id < areas.length; id++) {
      const area = areas[id];
      if (!hasDice(area)) continue;
      let piece = this._pieces.get(id);
      if (!piece) {
        const sprite = new Sprite({ anchor: ANCHOR });
        sprite.alpha = this._group && !this._group.has(id) ? 0.46 : 1;
        this.container.addChild(sprite);
        piece = { sprite };
        this._pieces.set(id, piece);
      }
      let center = geometry?.[id]?.center;
      if (!center) {
        this._plan = null;
        positions ??= computeCellPositions(grid.width, grid.height);
        center = {
          x: positions.x[area.centerCell] + CELL_WIDTH / 2,
          y: positions.y[area.centerCell] + CELL_HEIGHT / 2,
        };
      }

      if (piece.center !== center || piece.count !== area.dice || piece.owner !== area.owner) {
        piece.center = center;
        piece.count = area.dice;
        piece.owner = area.owner;
        changed = true;
      }
    }
    this._layout(changed);
  }

  _placement(mode) {
    const x = this._scaleX;
    const y = this._scaleY;
    if (mode === 'stacks' && this._geometry && this._bounds) {
      const minimum = this._displayMode === 'dice' ? MIN_STACK_WIDTH : 0;
      const stacks = planStacks(this._geometry, this._bounds, x, y, minimum);
      if (stacks) return stacks;
    }
    const centers = [];
    for (const [id, piece] of this._pieces) centers[id] = piece.center;
    return planNumbers(centers, this._bounds, x, y);
  }

  _layout(changed = true) {
    if (!this._pieces.size) return;
    let mode = this._displayMode;
    if (mode === 'dice') mode = this._compact ? 'angled' : 'stacks';
    if (mode !== 'number' && this._wantsSheet()) this._loadSheet();
    if (!this._sheet?.complete || !this._sheet.naturalWidth) mode = 'number';

    const x = this._scaleX;
    const y = this._scaleY;
    // Captures, reinforcements and palette changes reuse the same placement.
    this._plan ??= this._placement(mode);
    const { width, bases, stacked } = this._plan;
    if (mode === 'stacks' && !stacked) mode = 'angled';
    const style = `${mode}-${this._colorBlindMode}`;
    if (style !== this._style) {
      this._clearTextures();
      this._style = style;
    } else if (!changed) return;

    const sizes = [];
    for (const [id, piece] of this._pieces) {
      const { sprite, count, owner } = piece;
      const base = bases[id] ?? piece.center;
      const index = count > COLUMN_LIMIT ? (base.index ?? 0) : 0;
      const { texture, art, shape } = this._texture(owner, count, mode, index);
      sprite.texture = texture;
      piece.art = art;
      piece.shape = shape;
      const scale = width / art.unit;
      sprite.scale.set(scale / x, scale / y);
      sprite.position.set(
        base.x - art.base.x * sprite.scale.x,
        base.y - art.base.y * sprite.scale.y
      );
      sprite.zIndex = base.y;
      sizes[id] = {
        base,
        center: { x: sprite.x, y: sprite.y },
        width: art.width * scale,
        height: art.height * scale,
      };
    }
    this._onLayout?.(x, y, sizes);
  }

  destroy() {
    if (this._sheet) {
      this._sheet.onload = null;
      this._sheet.onerror = null;
      this._sheet = null;
    }
    this.container.destroy({ children: true });
    this._pieces.clear();
    this._clearTextures();
  }
}
