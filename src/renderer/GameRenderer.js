/**
 * Game Renderer
 *
 * Top-level PixiJS renderer that manages the Application, responsive scaling,
 * and child renderers (hex grid, dice, battle animation).
 *
 * @module renderer/GameRenderer
 */

import { Application, Container, UPDATE_PRIORITY } from 'pixi.js';
import { HexGridRenderer } from './HexGridRenderer.js';
import { DiceRenderer } from './DiceRenderer.js';
import { createBattleAnimation } from './BattleAnimation.js';
import { BASE_WIDTH, BASE_HEIGHT, HUD_BAR_HEIGHT } from './constants.js';
import { fitBoard } from './boardGeometry.js';
import { getTheme } from './themes.js';
import { createBurstEffect } from './ParticleEffect.js';
import { animateReinforcements } from './ReinforcementAnimation.js';
import { playCelebration } from './CelebrationEffect.js';

/**
 * The bot hubs and the game-over backdrop use a centered square stage. Map
 * preview, replays and live play fit the actual land bounds to the map slot
 * they pass to `setBoardViewport` (see fitBoard).
 *
 * @param {Object} options
 * @param {number} options.screenWidth - Canvas width in CSS pixels
 * @param {number} options.screenHeight - Canvas height in CSS pixels
 * @param {number} [options.topReserve=0] - Pixels reserved above the board
 * @param {number} [options.bottomReserve=0] - Pixels reserved below the board
 * @returns {{ scale: number, x: number, y: number }} Root transform
 */
export function computeBoardLayout({
  screenWidth,
  screenHeight,
  topReserve = 0,
  bottomReserve = 0,
}) {
  const availableHeight = Math.max(screenHeight - topReserve - bottomReserve, 1);
  const scale = Math.min(screenWidth / BASE_WIDTH, availableHeight / BASE_HEIGHT);
  return {
    scale,
    x: (screenWidth - BASE_WIDTH * scale) / 2,
    // Centered inside the band, then pushed down past whatever sits above it.
    y: topReserve + (availableHeight - BASE_HEIGHT * scale) / 2,
  };
}

export class GameRenderer {
  constructor() {
    /** @type {Application | null} */
    this.app = null;
    /** @type {Container} Scaled root container */
    this.root = new Container();
    /** @type {HexGridRenderer | null} */
    this.hexGrid = null;
    /** @type {DiceRenderer | null} */
    this.dice = null;
    /** @type {{ play, cancel, destroy, setColorBlindMode, setTheme, setViewport, container } | null} */
    this.battle = null;
    /** @type {boolean} */
    this.initialized = false;
    /** @type {string | null} Current theme name (null until first setTheme call) */
    this._theme = null;
    /** @type {boolean} Color-blind mode */
    this._colorBlindMode = false;
    /** The saved 'dice' preference follows the available board space. */
    this._diceDisplayMode = 'dice';
    /** @type {{ x: number, y: number }} Saved root position for screen shake */
    this._rootOrigin = { x: 0, y: 0 };
    /** @type {boolean} Whether a screen shake is active */
    this._shaking = false;
    /** @type {boolean} Whether a drawMap pre-init warning has been logged */
    this._warnedDrawMap = false;
    /** @type {boolean} Whether an update pre-init warning has been logged */
    this._warnedUpdate = false;
    this._viewport = null;
    this._rollViewport = null;
    this._observer = null;
  }

  /**
   * Initialize the PixiJS application.
   *
   * @param {HTMLCanvasElement} canvas
   * @returns {Promise<GameRenderer>}
   */
  async init(canvas) {
    try {
      this.app = new Application();
      await this.app.init({
        canvas,
        resizeTo: window,
        backgroundAlpha: 0,
        antialias: true,
        autoDensity: true,
        resolution: window.devicePixelRatio || 1,
      });

      // Pixi sets an inline touch-action of none. Leave pinch zoom and
      // panning to the browser while keeping double taps on the game board.
      canvas.style.touchAction = 'manipulation';
      this._canvas = canvas;
      this._rendering = true;
      this.app.stage.addChild(this.root);

      // Create child renderers
      this.hexGrid = new HexGridRenderer(this.root);
      // Attack arrows follow the final piece sizes, even after a late image load.
      this.dice = new DiceRenderer(this.hexGrid.container, (x, y, sizes) =>
        this.hexGrid.setScale(x, y, sizes)
      );
      /*
       * Seed the freshly-created dice renderer with the current mode. `_diceDisplayMode`
       * is the single source of truth; without this, a later setDiceDisplayMode() call
       * with the same value short-circuits on the equality guard and the child keeps its
       * own constructor default — leaving the two out of sync.
       */
      this.dice.setDiceDisplayMode(this._diceDisplayMode);
      this.battle = createBattleAnimation(this.app);

      // Responsive scaling
      this._onResize = () => this._resize();
      this._resize();
      window.addEventListener('resize', this._onResize);

      this.initialized = true;
      return this;
    } catch (err) {
      this.destroy();
      throw err;
    }
  }

  /**
   * Pixi's TickerPlugin keeps drawing a display:none canvas. Detach just its
   * draw callback so effects from the previous game can finish and release
   * their listeners. An empty ticker requests no more frames.
   */
  setRendering(enabled) {
    if (!this.initialized || this._rendering === enabled) return;
    const { app } = this;
    if (enabled) app.ticker.add(app.render, app, UPDATE_PRIORITY.LOW);
    else app.ticker.remove(app.render, app);
    this._rendering = enabled;
  }

  /** Map preview, replays and the playing screen lend the renderer their empty map slot. */
  setBoardViewport(element) {
    this._observer?.disconnect();
    this._observer = null;
    this._viewport = element;
    this._canvas.classList.toggle('dw-in-play', Boolean(element));
    if (element && typeof ResizeObserver === 'function') {
      this._observer = new ResizeObserver(() => this._layout());
      this._observer.observe(element);
    }
    this._layout();
  }

  /** The dice occupy the preview space only during a roll. */
  setRollViewport(element) {
    if (this._rollViewport) this._observer?.unobserve(this._rollViewport);
    this._rollViewport = element;
    if (element) this._observer?.observe(element);
    this._layoutBattle();
  }

  _layoutBattle() {
    if (this._rollViewport)
      this.battle.setViewport(this._rollViewport.getBoundingClientRect(), true);
    else this.battle.setViewport(this._viewport?.getBoundingClientRect() ?? null);
  }

  setAttackPreview(preview, group, showConnections) {
    this.hexGrid.setAttackPreview(preview, group, showConnections);
    this.dice.setGroup(group?.ids ?? null);
  }

  /** Recalculate scale to fit the game board in the window. */
  _resize() {
    if (!this.app) return;
    /*
     * The ResizePlugin (`resizeTo: window`) applies window resizes on the next
     * animation frame, so on a 'resize' event `app.screen` still holds the old
     * dimensions. Force the plugin's resize now so the layout below reads
     * fresh values — otherwise the board keeps a stale scale until the next
     * resize when the canvas becomes visible after leaving the title.
     */
    this.app.resize();
    this._layout();
  }

  _layout() {
    const rect = this._viewport?.getBoundingClientRect();
    const map = this.hexGrid.container;
    const base = computeBoardLayout({
      screenWidth: this.app.screen.width,
      screenHeight: this.app.screen.height,
      bottomReserve: HUD_BAR_HEIGHT,
    });
    const { scaleX, scaleY, x, y } =
      rect && this.hexGrid.bounds
        ? fitBoard(rect, this.hexGrid.bounds, map)
        : { scaleX: base.scale, scaleY: base.scale, x: base.x, y: base.y };
    this.root.scale.set(scaleX, scaleY);
    if (this._shaking) {
      this._rootOrigin.x = x;
      this._rootOrigin.y = y;
    }
    this.root.x = x;
    this.root.y = y;
    if (this.hexGrid.bounds) {
      const sx = scaleX * map.scale.x;
      const sy = scaleY * map.scale.y;
      this.dice.setScale(sx, sy, rect ?? this.app.screen, this.hexGrid.bounds);
      this._layoutBattle();
    }
  }

  drawMap(state) {
    if (!this.initialized) {
      if (!this._warnedDrawMap) {
        console.warn('[GameRenderer] drawMap called before initialization');
        this._warnedDrawMap = true;
      }
      return;
    }
    this.hexGrid.drawMap(state);
    this._layout();
    this.dice.drawAll(state, this.hexGrid._geometry);
  }

  /**
   * Update rendering after a state change.
   * @param {import('../engine/types.js').GameState} prevState
   * @param {import('../engine/types.js').GameState} nextState
   */
  update(prevState, nextState) {
    if (!this.initialized) {
      if (!this._warnedUpdate) {
        console.warn('[GameRenderer] update called before initialization');
        this._warnedUpdate = true;
      }
      return;
    }
    this.hexGrid.updateFromState(prevState, nextState);
    this.dice.drawAll(nextState, this.hexGrid._geometry);
  }

  /**
   * Convert a screen pixel position to a local position within the game map.
   * Used for hit testing.
   *
   * @param {number} screenX
   * @param {number} screenY
   * @returns {{ x: number, y: number }}
   */
  screenToMap(screenX, screenY) {
    if (!this.initialized) return { x: 0, y: 0 };

    // Convert viewport coordinates to canvas-local coordinates
    const rect = this.app.canvas.getBoundingClientRect();
    const canvasX = screenX - rect.left;
    const canvasY = screenY - rect.top;

    /*
     * Invert two transforms: the root container's responsive scale, then the
     * map container's fit-to-canvas scale (see HexGridRenderer.computeMapLayout).
     * Returns unscaled grid-local coordinates for hit testing.
     */
    const map = this.hexGrid.container;
    const localX = ((canvasX - this.root.x) / this.root.scale.x - map.x) / map.scale.x;
    const localY = ((canvasY - this.root.y) / this.root.scale.y - map.y) / map.scale.y;
    return { x: localX, y: localY };
  }

  /**
   * Hit test: which territory was clicked?
   * @param {number} screenX
   * @param {number} screenY
   * @returns {number} areaId (0 = no territory)
   */
  hitTest(screenX, screenY) {
    if (!this.initialized) return 0;
    const { x, y } = this.screenToMap(screenX, screenY);
    return this.dice.hitTest(x, y) || this.hexGrid.hitTest(x, y);
  }

  /**
   * Switch the visual theme.
   * @param {string} themeName - 'dark' or 'light'
   */
  setTheme(themeName) {
    if (this._theme === themeName) return;
    this._theme = themeName;
    if (!this.initialized) return;

    const theme = getTheme(themeName);
    this.hexGrid.setTheme(theme);
    this.battle.setTheme(theme);
    this.hexGrid.redrawAll();
  }

  /**
   * Toggle color-blind mode.
   * @param {boolean} enabled
   */
  setColorBlindMode(enabled) {
    if (this._colorBlindMode === enabled) return;
    this._colorBlindMode = enabled;
    if (!this.initialized) return;

    if (this.hexGrid) this.hexGrid.setColorBlindMode(enabled);
    if (this.dice) this.dice.setColorBlindMode(enabled);
    if (this.battle) this.battle.setColorBlindMode(enabled);

    // Repaint if we have state
    if (this.hexGrid && this.hexGrid._lastState) {
      this.hexGrid.redrawAll();
      this.dice.drawAll(this.hexGrid._lastState, this.hexGrid._geometry);
    }
  }

  /** Change the board style without advancing the displayed game state. */
  setDiceDisplayMode(mode) {
    if (this._diceDisplayMode === mode) return;
    this._diceDisplayMode = mode;
    if (!this.initialized) return;

    if (this.dice) this.dice.setDiceDisplayMode(mode);

    // Repaint if we have state
    if (this.hexGrid && this.hexGrid._lastState) {
      this.dice.drawAll(this.hexGrid._lastState, this.hexGrid._geometry);
    }
  }

  /**
   * Screen shake effect.
   * @param {number} intensity - Max pixel offset
   * @param {number} duration - Duration in ms
   * @returns {Promise<void>}
   */
  screenShake(intensity, duration) {
    if (!this.initialized || this._shaking) return Promise.resolve();
    this._shaking = true;
    this._rootOrigin.x = this.root.x;
    this._rootOrigin.y = this.root.y;

    let elapsed = 0;
    const ticker = this.app.ticker;
    const root = this.root;
    const origin = this._rootOrigin;

    return new Promise(resolve => {
      const tick = frame => {
        try {
          elapsed += frame.deltaMS;
          const t = Math.min(elapsed / duration, 1);
          const decay = 1 - t;
          root.x = origin.x + (Math.random() - 0.5) * 2 * intensity * decay;
          root.y = origin.y + (Math.random() - 0.5) * 2 * intensity * decay;

          if (t >= 1) {
            root.x = origin.x;
            root.y = origin.y;
            ticker.remove(tick);
            this._shaking = false;
            resolve();
          }
        } catch (err) {
          console.error('[GameRenderer] Screen shake tick error:', err);
          root.x = origin.x;
          root.y = origin.y;
          ticker.remove(tick);
          this._shaking = false;
          resolve();
        }
      };
      ticker.add(tick);
    });
  }

  /**
   * Play a particle burst at a territory center.
   * @param {number} areaId
   * @param {number} color
   */
  playParticleEffect(areaId, color) {
    if (!this.initialized || !this.hexGrid._lastState) return;
    const area = this.hexGrid._lastState.areas[areaId];
    if (!area) return;
    const { x, y } = this.hexGrid.centers[areaId];
    createBurstEffect(this.hexGrid.container, x, y, color, this.app.ticker);
  }

  /**
   * Animate reinforcement dice distribution.
   * @param {Array<{areaId: number, oldDice: number, newDice: number}>} changes
   * @returns {Promise<void>}
   */
  animateReinforcements(changes) {
    if (!this.initialized) return Promise.resolve();
    return animateReinforcements(changes, this.hexGrid, this.app.ticker);
  }

  /**
   * Play win celebration animation.
   * @param {number} winnerId
   * @param {import('../engine/types.js').GameState} state
   * @returns {Promise<void>}
   */
  playCelebration(winnerId, state) {
    return playCelebration(winnerId, state, this);
  }

  /**
   * Get the player color for a given owner index, respecting color-blind mode.
   * @param {number} owner
   * @returns {number}
   */
  getPlayerColor(owner) {
    if (this.hexGrid) return this.hexGrid._getPlayerColor(owner);
    return 0xffffff;
  }

  /** Get the PixiJS Application instance. */
  getApp() {
    return this.app;
  }

  /** Clean up. */
  destroy() {
    this._observer?.disconnect();
    window.removeEventListener('resize', this._onResize);
    if (this.battle) this.battle.destroy();
    if (this.dice) this.dice.destroy();
    if (this.hexGrid) this.hexGrid.destroy();
    if (this.app) this.app.destroy(true);
    this.initialized = false;
  }
}
