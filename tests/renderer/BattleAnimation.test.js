// @vitest-environment jsdom
/**
 * BattleAnimation cancel/teardown (#181).
 *
 * `cancel()` is what lets a game be abandoned mid-roll: it takes the roll off
 * the ticker, clears the dice, and — critically — resolves the promise `play()`
 * handed out. The AI loop and the human attack path are both parked on that
 * promise; if it is ever left hanging, `aiRunning` stays true and every later
 * game's AI is dead. Nothing else in the suite exercises it.
 *
 * Only the GPU-touching PixiJS surface is stubbed (the same idiom as
 * GameRendererDiceSync.test.js); the animation's own bookkeeping is real, and
 * the fake ticker exposes its callback count so "is this roll still driving the
 * canvas?" is directly observable.
 */

import { createBattleAnimation } from '../../src/renderer/BattleAnimation.js';
import { stackColors } from '../../src/renderer/stackArt.js';
import { getTheme } from '../../src/renderer/themes.js';
import { contrast } from '../helpers/contrast.js';

vi.mock('pixi.js', () => {
  class MockContainer {
    constructor() {
      this.children = [];
      this.visible = true;
      this.x = 0;
      this.y = 0;
      this.scale = {
        set(x, y = x) {
          this.x = x;
          this.y = y;
        },
      };
      this.destroyed = false;
    }

    addChild(child) {
      this.children.push(child);
      return child;
    }

    removeChildren() {
      const removed = this.children;
      this.children = [];
      return removed;
    }

    destroy() {
      this.destroyed = true;
    }
  }

  class MockGraphics extends MockContainer {
    shapes = [];

    rect(x, y, width, height) {
      this.shapes.push({ x, y, width, height });
      return this;
    }

    roundRect(x, y, width, height, radius) {
      this.shapes.push({ x, y, width, height, radius });
      return this;
    }

    circle() {
      this.shapes.push({ pip: true });
      return this;
    }

    fill(style) {
      this.shapes.at(-1).fill = style.color ?? style;
      return this;
    }

    stroke(style) {
      this.shapes.at(-1).stroke = style;
      return this;
    }

    clear() {
      this.shapes = [];
      return this;
    }
  }

  class MockText extends MockContainer {
    constructor(options) {
      super();
      this.text = options?.text ?? '';
      this.style = options.style;
      this.x = options.x;
      this.y = options.y;
      this.anchor = { set: () => {} };
    }
  }

  return { Container: MockContainer, Graphics: MockGraphics, Text: MockText };
});

/** Fake PixiJS app whose ticker reports how many callbacks are registered. */
function makeApp() {
  const callbacks = new Set();
  return {
    screen: { width: 840, height: 620 },
    stage: { addChild: () => {} },
    ticker: {
      add: cb => callbacks.add(cb),
      remove: cb => callbacks.delete(cb),
      get size() {
        return callbacks.size;
      },
      tick: (frame = { deltaTime: 1, deltaMS: 16 }) => {
        for (const cb of [...callbacks]) cb(frame);
      },
    },
  };
}

const RESULT = {
  success: true,
  attackerRoll: { values: [6, 5], total: 11 },
  defenderRoll: { values: [1], total: 1 },
};

/** Drive the ticker until the animation finishes (bounded so a bug fails fast). */
function runToCompletion(app) {
  for (let i = 0; i < 400 && app.ticker.size > 0; i++) app.ticker.tick();
}

const TIE = {
  success: false,
  attackerRoll: { values: Array(8).fill(6), dropped: [1, 2], total: 48 },
  defenderRoll: { values: Array(8).fill(6), total: 48 },
};

function expectInsidePanel(container, { left = 0, top = 0, width, height }) {
  const panel = container.children[0].shapes[0];
  const scale = container.scale.x;
  expect(scale).toBeGreaterThan(0);
  expect(scale).toBeLessThanOrEqual(1);
  expect(container.scale.y).toBe(scale);
  expect(container.x).toBeCloseTo(left + width / 2);
  const halfWidth = ((panel.width + panel.stroke.width) * scale) / 2;
  const halfHeight = ((panel.height + panel.stroke.width) * scale) / 2;
  expect(container.x - halfWidth).toBeGreaterThan(left);
  expect(container.x + halfWidth).toBeLessThan(left + width);
  expect(container.y - halfHeight).toBeGreaterThan(top);
  expect(container.y + halfHeight).toBeLessThan(top + height);
  expect(container.y + halfHeight).toBeGreaterThan(top + height - 16);
}

describe('BattleAnimation tabletop rolls', () => {
  it('fits a live 8v8 roll to the board across phone and landscape resizes without restarting', async () => {
    const app = makeApp();
    const anim = createBattleAnimation(app);
    const board = { left: 18, top: 70, width: 636, height: 420 };
    anim.setViewport(board);
    const pending = anim.play(TIE, 1, 2);
    const card = anim.container.children[0];
    expectInsidePanel(anim.container, board);
    for (const rect of [
      { left: 8, top: 92, width: 296, height: 235 },
      { left: 26, top: 45, width: 406, height: 84 },
      null,
    ]) {
      app.ticker.tick();
      anim.setViewport(rect);
      expectInsidePanel(anim.container, rect ?? app.screen);
      expect(anim.container.children[0]).toBe(card);
      expect(app.ticker.size).toBe(1);
    }
    runToCompletion(app);
    await pending;
    expect(card.destroyed).toBe(true);
  });

  it('shows attack, then defense, then the winning total and all settled faces', async () => {
    const app = makeApp();
    const anim = createBattleAnimation(app);
    const pending = anim.play(RESULT, 0, 1);
    const children = anim.container.children;
    const winner = children[1];
    const attack = children.find(child => child.text === '11');
    const defense = children.find(child => child.text === '1');
    expect(attack.visible || defense.visible || winner.visible).toBe(false);
    for (let i = 0; i < 100 && !attack.visible; i++) app.ticker.tick();
    expect(attack.visible).toBe(true);
    expect(defense.visible || winner.visible).toBe(false);
    for (let i = 0; i < 100 && !defense.visible; i++) app.ticker.tick();
    expect(defense.visible && winner.visible).toBe(true);
    expect(winner.shapes[0].y).toBeLessThan(0);
    const dice = children.filter(child => child.shapes?.some(shape => shape.pip));
    expect(dice.map(die => die.shapes.filter(shape => shape.pip).length)).toEqual([6, 5, 1]);
    expect(dice[0].x + dice[0].shapes[0].width).toBeLessThan(dice[1].x);
    expect(dice[0].y).toBeLessThan(dice[2].y);
    runToCompletion(app);
    await pending;
  });

  it.each([
    ['dark', false],
    ['light', true],
  ])(
    'shows kept dice and a defended tie immediately with reduced motion in %s mode',
    async (name, colorBlind) => {
      const app = makeApp();
      const anim = createBattleAnimation(app);
      const theme = getTheme(name);
      anim.setTheme(theme);
      anim.setColorBlindMode(colorBlind);
      const pending = anim.play(TIE, 7, 0, { reducedMotion: true, speed: 2 });
      const children = anim.container.children;
      const [bg, winner] = children;
      expect(bg.shapes[0].fill).toBe(theme.uiTableBase);
      expect(winner.visible).toBe(true);
      expect(winner.shapes[0].y).toBeGreaterThan(0);
      expect(winner.shapes[0].stroke.color).toBe(theme.uiTableGold);
      const text = children.filter(child => child.text && child.visible);
      expect(text.map(child => child.text)).toEqual(['ATTACK', '48', 'DEFENSE', '48']);
      expect(text[1].style).toMatchObject({ fontFamily: 'Lilita One', fill: theme.uiText });
      const dice = children.filter(child => child.shapes?.some(shape => shape.pip));
      expect(dice).toHaveLength(16);
      const positions = dice.map(die => [die.x, die.y]);
      expect(new Set(positions.map(pos => pos.join(','))).size).toBe(16);
      for (const [index, die] of dice.entries()) {
        const colors = stackColors(index < 8 ? 7 : 0, colorBlind);
        expect(die.shapes[1].fill).toBe(colors.top);
        const pips = die.shapes.filter(shape => shape.pip);
        expect(pips).toHaveLength(6);
        expect(contrast(pips[0].fill, colors.top)).toBeGreaterThanOrEqual(3);
      }

      // The 15-frame result hold observes the user's speed, even without rolling.
      for (let i = 0; i < 7; i++) app.ticker.tick();
      expect(anim.container.visible).toBe(true);
      expect(dice.map(die => [die.x, die.y])).toEqual(positions);
      app.ticker.tick();
      expect(app.ticker.size).toBe(0);
      await pending;
    }
  );
});

describe('BattleAnimation cancel/teardown', () => {
  it('cancel() resolves the promise play() handed out', async () => {
    const app = makeApp();
    const anim = createBattleAnimation(app);
    let done = false;
    const pending = anim.play(RESULT, 0, 1).then(() => {
      done = true;
    });
    expect(app.ticker.size).toBe(1);
    expect(done).toBe(false);

    anim.cancel();
    await pending;

    // A caller left awaiting here would wedge the AI loop for the rest of the session.
    expect(done).toBe(true);
    expect(app.ticker.size).toBe(0);
    expect(anim.container.visible).toBe(false);
    expect(anim.container.children).toHaveLength(0);
  });

  it('a cancelled animation stops driving the ticker', () => {
    const app = makeApp();
    const anim = createBattleAnimation(app);
    anim.play(RESULT, 0, 1);

    anim.cancel();

    // Left on, the callback would keep animating dice this cancel just disposed.
    expect(app.ticker.size).toBe(0);
    expect(() => app.ticker.tick()).not.toThrow();
  });

  it('play() after cancel starts a fresh animation that still finishes', async () => {
    const app = makeApp();
    const anim = createBattleAnimation(app);
    anim.play(RESULT, 0, 1);
    anim.cancel();

    let done = false;
    const pending = anim.play(RESULT, 0, 1).then(() => {
      done = true;
    });
    expect(app.ticker.size).toBe(1);

    runToCompletion(app);
    await pending;

    expect(done).toBe(true);
    expect(app.ticker.size).toBe(0);
  });

  it('cancel() is a no-op when nothing is playing', () => {
    const app = makeApp();
    const anim = createBattleAnimation(app);

    expect(() => anim.cancel()).not.toThrow();
    expect(app.ticker.size).toBe(0);
  });

  it('a second cancel() is inert', async () => {
    const app = makeApp();
    const anim = createBattleAnimation(app);
    let resolutions = 0;
    const pending = anim.play(RESULT, 0, 1).then(() => {
      resolutions++;
    });

    anim.cancel();
    /*
     * The stale resolver has to be released, not just called: re-invoking a
     * settled promise's resolve is silently ignored, so a leaked one only shows
     * up later — as a *different* roll's caller being resolved early. What is
     * observable here is that the repeat cancel finds nothing to do.
     */
    expect(() => anim.cancel()).not.toThrow();
    await pending;

    expect(resolutions).toBe(1);
    expect(app.ticker.size).toBe(0);
    expect(anim.container.visible).toBe(false);
  });

  it('a superseding play() releases the previous caller and removes the previous tick', async () => {
    const app = makeApp();
    const anim = createBattleAnimation(app);
    const first = anim.play(RESULT, 0, 1);
    const oldCard = anim.container.children[0];

    const second = anim.play(RESULT, 0, 1);
    await first;

    // Two live callbacks would fight over one container of dice.
    expect(oldCard.destroyed).toBe(true);
    expect(app.ticker.size).toBe(1);
    runToCompletion(app);
    await second;
  });

  it('frees the caller if a die fails to redraw during a roll', async () => {
    const app = makeApp();
    const anim = createBattleAnimation(app);
    const pending = anim.play(RESULT, 0, 1);
    const error = new Error('failed to draw');
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      anim.container.children[2].clear = () => {
        throw error;
      };
      app.ticker.tick();
      await pending;
      expect(log).toHaveBeenCalledWith(expect.stringContaining('tick error'), error);
      expect(app.ticker.size).toBe(0);
      expect(anim.container.children).toHaveLength(0);
    } finally {
      log.mockRestore();
    }
  });

  it('destroy() takes the roll off the ticker and frees its awaiting caller', async () => {
    const app = makeApp();
    const anim = createBattleAnimation(app);
    let done = false;
    const pending = anim.play(RESULT, 0, 1).then(() => {
      done = true;
    });

    anim.destroy();
    await pending;

    expect(done).toBe(true);
    // The container is gone; a surviving callback would tick against destroyed objects.
    expect(app.ticker.size).toBe(0);
    expect(() => app.ticker.tick()).not.toThrow();
  });

  it.each([{ success: true }, { ...RESULT, defenderRoll: { values: [7], total: 7 } }])(
    'play() with a malformed battleResult clears the roll in flight',
    async invalid => {
      const app = makeApp();
      const anim = createBattleAnimation(app);
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      let done = false;
      const pending = anim.play(RESULT, 0, 1).then(() => {
        done = true;
      });

      await anim.play(invalid, 0, 1, { reducedMotion: true });
      await pending;

      // The malformed call must not leave the previous roll running (or awaited) behind it.
      expect(done).toBe(true);
      expect(app.ticker.size).toBe(0);
      expect(anim.container.visible).toBe(false);
      expect(warn).toHaveBeenCalled();
      warn.mockRestore();
    }
  );
});
