import { Container, Graphics, Text } from 'pixi.js';
import { stackColors } from './stackArt.js';
import { getTheme } from './themes.js';

const PANEL_HEIGHT = 98;
const LABEL_WIDTH = 80;
const TOTAL_WIDTH = 64;
const ROW_OFFSET = 22;
const DIE_SIZE = 24;
const DIE_GAP = 30;
const offset = DIE_SIZE / 4;
const center = [0, 0];
const nw = [-offset, -offset];
const ne = [offset, -offset];
const sw = [-offset, offset];
const se = [offset, offset];
const PIPS = [
  [],
  [center],
  [nw, se],
  [nw, center, se],
  [nw, ne, sw, se],
  [nw, ne, center, sw, se],
  [nw, ne, [-offset, 0], [offset, 0], sw, se],
];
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

export function createBattleAnimation(app) {
  const container = new Container();
  container.visible = false;
  app.stage.addChild(container);

  let active = null;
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

  function play(battleResult, attackerPlayerIndex, defenderPlayerIndex, options = {}) {
    const speed = options.speed || 1;
    const reducedMotion = options.reducedMotion ?? false;

    // A replacement, even a malformed one, must release the previous turn.
    cancel();
    if (!hasFaces(battleResult?.attackerRoll) || !hasFaces(battleResult?.defenderRoll)) {
      console.warn('[BattleAnimation] Malformed battleResult, skipping roll:', battleResult);
      return Promise.resolve();
    }

    return new Promise(resolve => {
      active = { tick, resolve };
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

      app.ticker.add(tick);
    });
  }

  function cancel() {
    if (!active) return;
    const { tick, resolve } = active;
    active = null;
    try {
      app.ticker.remove(tick);
      container.visible = false;
      // Removal alone leaves Pixi's GraphicsContexts alive between rolls.
      for (const child of container.removeChildren()) {
        child.destroy({ children: true, context: true });
      }
    } finally {
      resolve();
    }
  }

  function destroy() {
    cancel();
    container.destroy();
  }

  return { play, cancel, destroy, container, setColorBlindMode, setTheme, setViewport };
}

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
