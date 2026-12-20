/**
 * Battle Animation
 *
 * Each side rolls in its own row in the preview dock. Dice bounce with the
 * original gravity and settle in fixed slots so all eight faces remain
 * readable. With reduced motion the final rolls appear immediately.
 *
 * @module renderer/BattleAnimation
 */

import { Container, Graphics, Text } from 'pixi.js';
import { getPipPositions } from './dicePips.js';
import { stackColors } from './stackArt.js';
import { getTheme } from './themes.js';

const PANEL_HEIGHT = 98;
const LABEL_WIDTH = 80;
const TOTAL_WIDTH = 64;
const ROW_OFFSET = 22;
const DIE_SIZE = 24;
const DIE_GAP = 30;
const PIPS = Array.from({ length: 7 }, (_, value) =>
  value ? getPipPositions(value, DIE_SIZE * 0.25) : []
);
const GRAVITY = 3;
const BOUNCE_REDUCTION = 3;
const MAX_BOUNCES = 2;
const INITIAL_UP_MAX = 22;
const SETTLE_FRAMES = 15;

function hasFaces(roll) {
  return (
    Array.isArray(roll?.values) &&
    roll.values.length > 0 &&
    roll.values.every(face => Number.isInteger(face) && face >= 1 && face <= 6)
  );
}

/**
 * Create a battle animation manager.
 *
 * @param {import('pixi.js').Application} app - PixiJS app (for ticker)
 * @returns {{ play: Function, cancel: Function, destroy: Function, container: Container,
 *   setColorBlindMode: Function, setTheme: Function, setViewport: Function }}
 */
export function createBattleAnimation(app) {
  const container = new Container();
  container.visible = false;
  app.stage.addChild(container);

  /** @type {(() => void) | null} Resolve function for pending animation */
  let pendingResolve = null;
  /** @type {(() => void) | null} Ticker callback driving the current roll */
  let activeTick = null;
  /** @type {boolean} Color-blind mode */
  let colorBlindMode = false;
  let theme = getTheme('dark');
  let viewport = null;
  let inDock = false;
  let panelWidth = 0;

  function setColorBlindMode(enabled) {
    colorBlindMode = enabled;
  }

  function setTheme(nextTheme) {
    theme = nextTheme;
  }

  // The animation is a stage sibling of the board and uses screen pixels.
  // A resize only moves its parent transform, leaving the roll in flight.
  function placePanel() {
    const { left = 0, top = 0, width, height } = viewport ?? app.screen;
    const inset = inDock ? 0 : Math.min(12, width * 0.05, height * 0.05);
    const scale = Math.min(
      1,
      (width - 2 * inset) / panelWidth,
      (height - 2 * inset) / PANEL_HEIGHT
    );
    container.scale.set(scale);
    container.x = left + width / 2;
    container.y = inDock ? top + height / 2 : top + height - inset - (PANEL_HEIGHT / 2) * scale;
  }

  /** The regular board viewport is the fallback until the roll slot mounts. */
  function setViewport(rect, dock = false) {
    inDock = dock;
    viewport = rect;
    if (container.visible) placePanel();
  }

  /*
   * Detach and destroy the current play's display objects. removeChildren()
   * alone leaks each child's GraphicsContext (pixi v8 frees it only on an
   * explicit destroy({ context: true })), which adds up over the many battles
   * of a long game.
   */
  function disposeChildren() {
    for (const child of container.removeChildren()) {
      child.destroy({ children: true, context: true });
    }
  }

  /**
   * Play a battle animation and return a Promise that resolves when done.
   *
   * @param {Object} battleResult - From engine: { attackerRoll, defenderRoll, success }
   * @param {number} attackerPlayerIndex - Player index of attacker
   * @param {number} defenderPlayerIndex - Player index of defender
   * @param {Object} [options]
   * @param {number} [options.speed=1] - Speed multiplier
   * @param {boolean} [options.reducedMotion=false] - Show only the settled result
   * @returns {Promise<void>}
   */
  function play(battleResult, attackerPlayerIndex, defenderPlayerIndex, options = {}) {
    const speed = options.speed || 1;
    const reducedMotion = options.reducedMotion ?? false;

    if (!hasFaces(battleResult?.attackerRoll) || !hasFaces(battleResult?.defenderRoll)) {
      /*
       * Nothing to roll. Go out through cancel() rather than just hiding the
       * container: a roll already in flight owns a ticker callback and an
       * unresolved promise, and returning past that bookkeeping would leave it
       * animating invisibly with its caller awaiting forever.
       */
      console.warn('[BattleAnimation] Malformed battleResult, skipping roll:', battleResult);
      cancel();
      return Promise.resolve();
    }

    // Release the previous caller and detach its ticker before replacing the dice.
    if (pendingResolve) cancel();

    return new Promise(resolve => {
      pendingResolve = resolve;
      container.visible = true;

      // Luck rolls contain dropped dice too. Only the kept faces score.
      const { attackerRoll, defenderRoll, success } = battleResult;
      const slots = Math.max(3, attackerRoll.values.length, defenderRoll.values.length);
      panelWidth = LABEL_WIDTH + slots * DIE_GAP + TOTAL_WIDTH;
      placePanel();
      const left = -panelWidth / 2;
      const totalX = panelWidth / 2 - TOTAL_WIDTH / 2;
      const bg = new Graphics();
      bg.roundRect(left, -PANEL_HEIGHT / 2, panelWidth, PANEL_HEIGHT, 16)
        .fill({ color: theme.uiTableBase, alpha: 0.96 })
        .stroke({ color: theme.uiTableRim, width: 1.5 });
      bg.rect(left + 12, -0.5, panelWidth - 24, 1).fill({ color: theme.uiTableRim, alpha: 0.55 });
      container.addChild(bg);

      // A frame around the winning total also distinguishes a defended tie.
      const winner = new Graphics();
      winner
        .roundRect(totalX - 24, (success ? -ROW_OFFSET : ROW_OFFSET) - 18, 48, 36, 10)
        .fill({ color: theme.uiTableGold, alpha: 0.14 })
        .stroke({ color: theme.uiTableGold, width: 2 });
      winner.visible = reducedMotion;
      container.addChild(winner);

      function addRow(label, roll, playerIndex, side) {
        const y = side * ROW_OFFSET;
        const colors = stackColors(playerIndex, colorBlindMode);
        const dice = createDiceSet(roll.values, colors, left + LABEL_WIDTH, side, reducedMotion);
        for (const d of dice) container.addChild(d.gfx);
        container.addChild(createText(label, left + LABEL_WIDTH / 2, y, 15, theme.uiTableMuted));
        const total = createText(roll.total, totalX, y, 32, theme.uiText);
        total.visible = reducedMotion;
        container.addChild(total);
        return { dice, total };
      }
      const attack = addRow('ATTACK', attackerRoll, attackerPlayerIndex, -1);
      const defense = addRow('DEFENSE', defenderRoll, defenderPlayerIndex, 1);

      let rolling = reducedMotion ? null : attack;
      let settleWait = 0;

      function tick() {
        try {
          if (rolling) {
            if (!updateDice(rolling.dice, speed)) return;
            rolling.total.visible = true;
            rolling = rolling === attack ? defense : null;
            winner.visible = !rolling;
          } else if (++settleWait >= SETTLE_FRAMES / speed) {
            cancel();
          }
        } catch (err) {
          console.error('[BattleAnimation] tick error, aborting:', err);
          cancel();
        }
      }

      activeTick = tick;
      app.ticker.add(tick);
    });
  }

  /**
   * Stop the roll in flight and clear the dice off the canvas, resolving the
   * promise `play()` handed out so its awaiting caller isn't left hanging.
   * Used when a game is abandoned mid-battle (#181) — without it the dice keep
   * tumbling over whatever the canvas shows next.
   */
  function cancel() {
    if (activeTick) {
      app.ticker.remove(activeTick);
      activeTick = null;
    }
    /*
     * Take the resolver first and release it in a `finally`, so a throw while
     * tearing down the display objects still frees the awaiting caller — the AI
     * loop is parked on this promise, and leaking it wedges every later turn.
     */
    const resolveFn = pendingResolve;
    pendingResolve = null;
    try {
      container.visible = false;
      disposeChildren();
    } finally {
      if (resolveFn) resolveFn();
    }
  }

  function destroy() {
    if (activeTick) {
      app.ticker.remove(activeTick);
      activeTick = null;
    }
    if (pendingResolve) {
      pendingResolve();
      pendingResolve = null;
    }
    container.destroy({ children: true, context: true });
  }

  return { play, cancel, destroy, container, setColorBlindMode, setTheme, setViewport };
}

/**
 * Create a set of animated dice.
 */
function createDiceSet(values, colors, left, side, reducedMotion) {
  return values.map((finalValue, i) => {
    const gfx = new Graphics();
    const die = {
      gfx,
      colors,
      finalValue,
      x: left + (i + 0.5) * DIE_GAP,
      y: side * ROW_OFFSET,
      drift: reducedMotion ? 0 : side * 4,
      z: reducedMotion ? 0 : Math.random() * 10,
      up: reducedMotion ? 0 : Math.random() * INITIAL_UP_MAX,
      bc: 0,
      settled: reducedMotion,
    };
    drawDieFace(die, reducedMotion ? finalValue : 0);
    gfx.x = die.x + die.drift;
    gfx.y = die.y;
    return die;
  });
}

/** Update dice positions. Returns true when all settled. */
function updateDice(dice, speed) {
  let allSettled = true;

  for (const d of dice) {
    if (d.settled) continue;
    allSettled = false;

    // Gravity on z-axis
    d.up -= GRAVITY * speed;
    d.z += d.up * speed;

    if (d.z < 0) {
      d.z = 0;
      d.bc++;
      if (d.bc >= MAX_BOUNCES) {
        d.settled = true;
        d.drift = 0;
      } else {
        d.up = 5 - d.bc * BOUNCE_REDUCTION;
      }
    }

    // Keep the original bounce duration but confine the arc to this row.
    d.drift *= 0.8 ** speed;
    d.gfx.x = d.x + d.drift;
    d.gfx.y = d.y - Math.min(6, d.z * 0.08);
    drawDieFace(d, d.settled ? d.finalValue : Math.floor(Math.random() * 6) + 1);
  }

  return allSettled;
}

/** Draw a single die face. */
function drawDieFace(die, value) {
  if (die.face === value) return;
  die.face = value;
  const { gfx, colors } = die;
  gfx.clear();

  const half = DIE_SIZE / 2;
  gfx
    .roundRect(-half, -half + 2, DIE_SIZE, DIE_SIZE, 5)
    .fill(colors.front)
    .stroke({ width: 1.5, color: colors.ink });
  gfx
    .roundRect(-half, -half - 1, DIE_SIZE, DIE_SIZE, 5)
    .fill(colors.top)
    .stroke({ width: 1.5, color: colors.ink });
  for (const [px, py] of PIPS[value]) {
    gfx.circle(px, py - 1, 2.3).fill(colors.ink);
  }
}

function createText(value, x, y, fontSize, fill) {
  return new Text({
    text: String(value),
    style: { fontFamily: 'Lilita One', fontSize, fill },
    x,
    y,
    anchor: { x: 0.5, y: 0.5 },
  });
}
