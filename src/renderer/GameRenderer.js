import { Application, Container, UPDATE_PRIORITY } from 'pixi.js';
import { HexGridRenderer } from './HexGridRenderer.js';
import { DiceRenderer } from './DiceRenderer.js';
import { createBattleAnimation } from './BattleAnimation.js';
import { BASE_WIDTH, BASE_HEIGHT, HUD_BAR_HEIGHT } from './constants.js';
import { fitBoard } from './boardGeometry.js';
import { getTheme } from './themes.js';
import { animate, animateReinforcements, burst } from './effects.js';

// The bot hubs and game-over screen use a centered square behind their controls.
function backdropLayout({ width, height }) {
  const available = Math.max(height - HUD_BAR_HEIGHT, 1);
  const scale = Math.min(width / BASE_WIDTH, available / BASE_HEIGHT);
  return {
    scaleX: scale,
    scaleY: scale,
    x: (width - BASE_WIDTH * scale) / 2,
    y: (available - BASE_HEIGHT * scale) / 2,
  };
}

export class GameRenderer {
  constructor(preferences) {
    this.app = null;
    this.root = new Container();
    this.hexGrid = null;
    this.dice = null;
    this.battle = null;
    this.initialized = false;
    this._preferences = preferences;
    this._shakeOrigin = null;
    this._viewport = null;
    this._rollViewport = null;
    this._observer = null;
  }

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

      this.hexGrid = new HexGridRenderer(this.root);
      // Attack arrows follow the final piece sizes, even after a late image load.
      this.dice = new DiceRenderer(this.hexGrid.container, (x, y, sizes) =>
        this.hexGrid.setScale(x, y, sizes)
      );
      this.battle = createBattleAnimation(this.app);
      if (this._preferences) this.setPreferences(this._preferences);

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

  _layoutBattle(rect) {
    if (this._rollViewport)
      this.battle.setViewport(this._rollViewport.getBoundingClientRect(), true);
    else this.battle.setViewport(rect ?? this._viewport?.getBoundingClientRect() ?? null);
  }

  setAttackPreview(preview, group, showConnections) {
    this.hexGrid.setAttackPreview(preview, group, showConnections);
    this.dice.setGroup(group?.ids ?? null);
  }

  _resize() {
    // ResizePlugin normally waits a frame, leaving stale dimensions on the first draw.
    this.app.resize();
    this._layout();
  }

  _layout() {
    const rect = this._viewport?.getBoundingClientRect();
    const map = this.hexGrid.container;
    const { scaleX, scaleY, x, y } =
      rect && this.hexGrid.bounds
        ? fitBoard(rect, this.hexGrid.bounds, map)
        : backdropLayout(this.app.screen);
    this.root.scale.set(scaleX, scaleY);
    if (this._shakeOrigin) {
      this._shakeOrigin.x = x;
      this._shakeOrigin.y = y;
    }
    this.root.x = x;
    this.root.y = y;
    if (this.hexGrid.bounds) {
      const sx = scaleX * map.scale.x;
      const sy = scaleY * map.scale.y;
      this.dice.setScale(sx, sy, rect ?? this.app.screen, this.hexGrid.bounds);
      this._layoutBattle(rect);
    }
  }

  _warnBeforeInit(method) {
    this._warned ??= new Set();
    if (this._warned.has(method)) return;
    this._warned.add(method);
    console.warn(`[GameRenderer] ${method} called before initialization`);
  }

  drawMap(state) {
    if (!this.initialized) return this._warnBeforeInit('drawMap');
    this.hexGrid.drawMap(state);
    this._layout();
    this.dice.drawAll(state, this.hexGrid._geometry);
  }

  update(prevState, nextState) {
    if (!this.initialized) return this._warnBeforeInit('update');
    this.hexGrid.updateFromState(prevState, nextState);
    this.dice.drawAll(nextState, this.hexGrid._geometry);
  }

  // Undo both transforms. Visible stacks take priority over the land behind them.
  hitTest(screenX, screenY) {
    if (!this.initialized) return 0;
    const { left, top } = this.app.canvas.getBoundingClientRect();
    const { root, hexGrid } = this;
    const map = hexGrid.container;
    const x = ((screenX - left - root.x) / root.scale.x - map.x) / map.scale.x;
    const y = ((screenY - top - root.y) / root.scale.y - map.y) / map.scale.y;
    return this.dice.hitTest(x, y) || hexGrid.hitTest(x, y);
  }

  setPreferences(preferences) {
    // Keep the latest preferences if they arrive while Pixi is starting.
    this._preferences = preferences;
    if (!this.hexGrid) return;
    const { colorBlindMode, diceDisplayMode } = preferences;
    const theme = getTheme(preferences.theme);
    this.hexGrid.setTheme(theme);
    this.battle.setTheme(theme);
    this.hexGrid.setColorBlindMode(colorBlindMode);
    this.dice.setColorBlindMode(colorBlindMode);
    this.battle.setColorBlindMode(colorBlindMode);
    this.dice.setDiceDisplayMode(diceDisplayMode);
  }

  screenShake(intensity, duration) {
    if (!this.initialized || this._shakeOrigin) return Promise.resolve();
    const { root } = this;
    const origin = { x: root.x, y: root.y };
    this._shakeOrigin = origin;
    return animate(
      this.app.ticker,
      duration,
      elapsed => {
        const decay = 1 - elapsed / duration;
        root.x = origin.x + (Math.random() - 0.5) * 2 * intensity * decay;
        root.y = origin.y + (Math.random() - 0.5) * 2 * intensity * decay;
      },
      () => {
        root.x = origin.x;
        root.y = origin.y;
        this._shakeOrigin = null;
      }
    ).done;
  }

  playParticleEffect(areaId, owner) {
    if (!this.initialized) return;
    const center = this.hexGrid.centers[areaId];
    if (center)
      burst(
        this.hexGrid.container,
        this.app.ticker,
        center.x,
        center.y,
        this.hexGrid.getPlayerColor(owner)
      );
  }

  animateReinforcements(changes) {
    if (!this.initialized) return Promise.resolve();
    return animateReinforcements(changes, this.hexGrid, this.app.ticker);
  }

  playCelebration() {
    if (!this.initialized) return Promise.resolve();
    const { container } = this.hexGrid;
    burst(container, this.app.ticker, BASE_WIDTH / 2 - container.x, 350);
    return animate(this.app.ticker, 1500).done;
  }

  destroy() {
    this._observer?.disconnect();
    window.removeEventListener('resize', this._onResize);
    this.battle?.destroy();
    this.dice?.destroy();
    this.hexGrid?.destroy();
    this.app?.destroy(true);
    this.battle = null;
    this.dice = null;
    this.hexGrid = null;
    this.app = null;
    this.initialized = false;
  }
}
