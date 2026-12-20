// @vitest-environment jsdom
/**
 * Regression test for PR #19 — the dice display mode must reach the child
 * DiceRenderer at startup.
 *
 * `GameRenderer._diceDisplayMode` is the single source of truth, but the child
 * `DiceRenderer` carries its own constructor default (`'dice'`). When the
 * configured mode equals the value main.jsx pushes at startup, the equality
 * guard in `setDiceDisplayMode` short-circuits — so `init()` must seed the
 * child directly, or the child keeps its own default and the two fall out of
 * sync (the original #19 desync).
 *
 * Because the app default is now itself `'dice'` (it matches the child's own
 * constructor default), these tests deliberately apply the *divergent* mode
 * (`'number'`) before `init()`. Otherwise the child would read `'dice'` by
 * coincidence of its own default and a missing seed would go undetected.
 *
 * Only the GPU-touching PixiJS surface (`Application`, `Container`) and the
 * unrelated child renderers are stubbed; the real `DiceRenderer` is exercised
 * so the desync this guards against is reproduced faithfully.
 */

import { Ticker } from 'pixi.js';
import { GameRenderer } from '../../src/renderer/GameRenderer.js';
import { BASE_WIDTH, BASE_HEIGHT, HUD_BAR_HEIGHT } from '../../src/renderer/constants.js';

vi.mock('pixi.js', async importOriginal => {
  const actual = await importOriginal();
  class MockContainer {
    constructor() {
      // Record the applied scale so _resize()'s layout math can be asserted.
      this.scale = {
        x: 1,
        y: 1,
        set: s => {
          this.scale.x = s;
          this.scale.y = s;
        },
      };
      this.children = [];
      this.x = 0;
      this.y = 0;
    }

    addChild(child) {
      this.children.push(child);
      return child;
    }

    destroy() {}
  }
  return {
    ...actual,
    Container: MockContainer,
    Application: class MockApplication {
      constructor() {
        this.stage = { addChild: () => {} };
        this.screen = { width: 800, height: 600 };
        this.ticker = { add: () => {}, remove: () => {} };
      }

      async init() {}

      /* The ResizePlugin surface: _resize() forces it before reading screen dims. */
      resize() {}

      destroy() {}
    },
  };
});

vi.mock('../../src/renderer/HexGridRenderer.js', async () => {
  const { Container } = await import('pixi.js');
  return {
    HexGridRenderer: class {
      constructor() {
        this.container = new Container();
      }
      destroy() {}
    },
  };
});

vi.mock('../../src/renderer/BattleAnimation.js', () => ({
  createBattleAnimation: () => ({ play: () => {}, destroy: () => {} }),
}));

describe('GameRenderer on the illustrated title', () => {
  it('suspends drawing only, then draws once per tick after effects update', async () => {
    const renderer = new GameRenderer();
    await renderer.init(document.createElement('canvas'));
    const app = renderer.app;
    const events = [];
    // Match Pixi's TickerPlugin registration, with a real ticker and no GPU.
    app.ticker = new Ticker();
    app.render = () => events.push('draw');
    app.ticker.add(app.render, app);
    app.ticker.addOnce(() => events.push('finish effect'));
    renderer.setRendering(false);
    renderer.setRendering(false);
    app.ticker.update(1);
    expect(events).toEqual(['finish effect']);
    expect(app.ticker.count).toBe(0);

    renderer.setRendering(true);
    renderer.setRendering(true);
    app.ticker.addOnce(() => events.push('update'));
    app.ticker.update(20);
    expect(events).toEqual(['finish effect', 'update', 'draw']);
    expect(app.ticker.count).toBe(1);
    app.ticker.destroy();
    renderer.destroy();
  });
});

describe('GameRenderer init() dice-display sync', () => {
  it('seeds the child from the pre-init mode, not the child default (regression for #19)', async () => {
    const renderer = new GameRenderer();

    /*
     * Apply a mode that diverges from the child DiceRenderer's own 'dice'
     * constructor default *before* the child exists. Pre-init, setDiceDisplayMode
     * only updates the field — it returns at the !initialized guard.
     */
    renderer.setDiceDisplayMode('number');
    expect(renderer._diceDisplayMode).toBe('number');

    await renderer.init(document.createElement('canvas'));

    /*
     * The child's own default is 'dice', so it can only read 'number' if init()
     * seeded it from GameRenderer._diceDisplayMode. Drop that seed and #19 regresses.
     */
    expect(renderer.dice._displayMode).toBe('number');
  });

  it('keeps the child in sync even when a later setDiceDisplayMode no-ops on the guard', async () => {
    const renderer = new GameRenderer();
    renderer.setDiceDisplayMode('number'); // diverge from the child's 'dice' default pre-init
    await renderer.init(document.createElement('canvas'));

    /*
     * A later push of the *same* mode short-circuits on the equality guard, so it
     * cannot fix the child — the child must already be correct from init()'s seed.
     * (This is the exact startup interaction #19 was filed for.)
     */
    renderer.setDiceDisplayMode('number');
    expect(renderer.dice._displayMode).toBe('number');
  });

  it('still propagates an explicit change that differs from the default', async () => {
    const renderer = new GameRenderer();
    await renderer.init(document.createElement('canvas'));

    renderer.setDiceDisplayMode('number');
    expect(renderer.dice._displayMode).toBe('number');
  });
});

describe('GameRenderer touch gestures', () => {
  it('allows pinch zoom after Pixi sets up the canvas', async () => {
    const renderer = new GameRenderer();
    const canvas = document.createElement('canvas');
    canvas.style.touchAction = 'none';
    await renderer.init(canvas);
    expect(canvas.style.touchAction).toBe('manipulation');
    renderer.destroy();
  });
});

describe('GameRenderer init() completion flag', () => {
  // The start guard reads this flag — GameController.startNewGame refuses to
  // start on `!renderer.initialized` (#211 item 14), so it is a contract now.
  it('reports itself initialized once init() has succeeded', async () => {
    const renderer = new GameRenderer();
    expect(renderer.initialized).toBe(false);

    await renderer.init(document.createElement('canvas'));

    expect(renderer.initialized).toBe(true);
  });
});

describe('GameRenderer _resize()', () => {
  it('forces app.resize() before reading screen dims (regression: stale title→game scale)', async () => {
    const renderer = new GameRenderer();
    await renderer.init(document.createElement('canvas'));

    /*
     * The ResizePlugin applies a window resize on the next frame, so app.screen
     * still holds the OLD dims when _resize() runs on the 'resize' event. Model
     * that: screen reads stale until app.resize() (which _resize must force
     * first) refreshes it. If _resize() read app.screen without forcing the
     * resize, the scale below would reflect the stale 400×300.
     */
    renderer.app.screen = { width: 400, height: 300 };
    renderer.app.resize = () => {
      renderer.app.screen = { width: 1200, height: 900 };
    };

    renderer._resize();

    const expected = Math.min(1200 / BASE_WIDTH, (900 - HUD_BAR_HEIGHT) / BASE_HEIGHT);
    expect(renderer.root.scale.x).toBeCloseTo(expected);
  });
});
