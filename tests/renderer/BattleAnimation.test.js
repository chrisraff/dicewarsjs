// @vitest-environment jsdom
import { Container } from 'pixi.js';
import { testTicker } from './fixtures.js';
import { createBattleAnimation } from '../../src/renderer/BattleAnimation.js';
import { stackColors } from '../../src/renderer/stackArt.js';
import { getTheme } from '../../src/renderer/themes.js';
import { contrast } from '../helpers/contrast.js';

let app;
let anim;
beforeEach(() => {
  app = { screen: { width: 840, height: 620 }, stage: new Container(), ticker: testTicker() };
  anim = createBattleAnimation(app);
});
afterEach(() => {
  if (!anim.container.destroyed) anim.destroy();
  vi.restoreAllMocks();
});

function shapes(gfx, action = 'fill') {
  return (gfx.context?.instructions ?? [])
    .filter(i => i.action === action)
    .map(({ data: { path, style } }) => {
      const command = path.instructions.at(-1);
      return {
        type: command.action,
        coords: command.data,
        color: `#${style.color.toString(16).padStart(6, '0')}`,
        width: style.width,
      };
    });
}

const pips = gfx => shapes(gfx).filter(shape => shape.type === 'circle');
const rolledDice = () => anim.container.children.filter(child => pips(child).length);

const RESULT = {
  success: true,
  attackerRoll: { values: [6, 5], total: 11 },
  defenderRoll: { values: [1], total: 1 },
};

/** Drive the ticker until the animation finishes (bounded so a bug fails fast). */
function runToCompletion() {
  for (let i = 0; i < 400 && app.ticker.count > 0; i++) app.ticker.advance();
}

const TIE = {
  success: false,
  attackerRoll: { values: Array(8).fill(6), dropped: [1, 2], total: 48 },
  defenderRoll: { values: Array(8).fill(6), total: 48 },
};

function expectInsidePanel(container, { left = 0, top = 0, width, height }) {
  const [panel] = shapes(container.children[0], 'stroke');
  const scale = container.scale.x;
  expect(scale).toBeGreaterThan(0);
  expect(scale).toBeLessThanOrEqual(1);
  expect(container.scale.y).toBe(scale);
  expect(container.x).toBeCloseTo(left + width / 2);
  const halfWidth = ((panel.coords[2] + panel.width) * scale) / 2;
  const halfHeight = ((panel.coords[3] + panel.width) * scale) / 2;
  expect(container.x - halfWidth).toBeGreaterThan(left);
  expect(container.x + halfWidth).toBeLessThan(left + width);
  expect(container.y - halfHeight).toBeGreaterThan(top);
  expect(container.y + halfHeight).toBeLessThan(top + height);
  expect(container.y + halfHeight).toBeGreaterThan(top + height - 16);
}

describe('BattleAnimation tabletop rolls', () => {
  it('fits a live 8v8 roll to the board across phone and landscape resizes without restarting', async () => {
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
      app.ticker.advance();
      anim.setViewport(rect);
      expectInsidePanel(anim.container, rect ?? app.screen);
      expect(anim.container.children[0]).toBe(card);
      expect(app.ticker.count).toBe(1);
    }
    // When the HUD lends its actual slot, center the roll and use its full height.
    anim.setViewport({ left: 10, top: 300, width: 720, height: 60 }, true);
    expect(anim.container.x).toBe(370);
    expect(anim.container.y).toBe(330);
    expect(anim.container.children[0]).toBe(card);
    runToCompletion();
    await pending;
    expect(card.destroyed).toBe(true);
  });

  it('shows attack, then defense, then the winning total and all settled faces', async () => {
    const pending = anim.play(RESULT, 0, 1);
    const children = anim.container.children;
    const winner = children[1];
    const attack = children.find(child => child.text === '11');
    const defense = children.find(child => child.text === '1');
    expect(attack.visible || defense.visible || winner.visible).toBe(false);
    for (let i = 0; i < 100 && !attack.visible; i++) app.ticker.advance();
    expect(attack.visible).toBe(true);
    expect(defense.visible || winner.visible).toBe(false);
    for (let i = 0; i < 100 && !defense.visible; i++) app.ticker.advance();
    expect(defense.visible && winner.visible).toBe(true);
    expect(shapes(winner)[0].coords[1]).toBeLessThan(0);
    const dice = rolledDice();
    expect(dice.map(die => pips(die).length)).toEqual([6, 5, 1]);
    expect(dice[0].x + shapes(dice[0])[0].coords[2]).toBeLessThan(dice[1].x);
    expect(dice[0].y).toBeLessThan(dice[2].y);
    runToCompletion();
    await pending;
  });

  it.each([
    ['dark', false],
    ['light', true],
  ])(
    'shows kept dice and a defended tie immediately with reduced motion in %s mode',
    async (name, colorBlind) => {
      const theme = getTheme(name);
      anim.setTheme(theme);
      anim.setColorBlindMode(colorBlind);
      const pending = anim.play(TIE, 7, 0, { reducedMotion: true, speed: 2 });
      const children = anim.container.children;
      const [bg, winner] = children;
      expect(shapes(bg)[0].color).toBe(theme.uiTableBase);
      expect(winner.visible).toBe(true);
      expect(shapes(winner)[0].coords[1]).toBeGreaterThan(0);
      expect(shapes(winner, 'stroke')[0].color).toBe(theme.uiTableGold);
      const text = children.filter(child => child.text && child.visible);
      expect(text.map(child => child.text)).toEqual(['ATTACK', '48', 'DEFENSE', '48']);
      expect(text[1].style).toMatchObject({ fontFamily: 'Lilita One', fill: theme.uiText });
      const dice = rolledDice();
      expect(dice).toHaveLength(16);
      const positions = dice.map(die => [die.x, die.y]);
      expect(new Set(positions.map(pos => pos.join(','))).size).toBe(16);
      for (const [index, die] of dice.entries()) {
        const colors = stackColors(index < 8 ? 7 : 0, colorBlind);
        expect(shapes(die)[1].color).toBe(colors.top);
        const dots = pips(die);
        expect(dots).toHaveLength(6);
        expect(contrast(dots[0].color, colors.top)).toBeGreaterThanOrEqual(3);
      }

      // The 15-frame result hold observes the user's speed, even without rolling.
      for (let i = 0; i < 7; i++) app.ticker.advance();
      expect(anim.container.visible).toBe(true);
      expect(dice.map(die => [die.x, die.y])).toEqual(positions);
      app.ticker.advance();
      expect(app.ticker.count).toBe(0);
      await pending;
    }
  );
});

it('draws all six kept faces at distinct points inside each die', async () => {
  const roll = { values: [1, 2, 3, 4, 5, 6], total: 21 };
  const pending = anim.play({ ...RESULT, attackerRoll: roll }, 0, 1, { reducedMotion: true });
  const dice = rolledDice().slice(0, 6);
  expect(dice.map(die => pips(die).length)).toEqual(roll.values);
  for (const die of dice) {
    const positions = pips(die).map(dot => dot.coords.slice(0, 2));
    expect(new Set(positions.map(xy => xy.join(','))).size).toBe(positions.length);
    for (const [x, y] of positions) {
      expect(Math.abs(x)).toBeLessThan(10);
      expect(Math.abs(y)).toBeLessThan(10);
    }
  }
  expect(pips(dice[0])[0].coords.slice(0, 2)).toEqual([0, -1]);
  anim.cancel();
  await pending;
});

describe('battle cancellation', () => {
  it.each(['cancel', 'destroy'])('releases the turn and destroys the dice on %s', async method => {
    const pending = anim.play(RESULT, 0, 1);
    const context = anim.container.children[0].context;
    anim[method]();
    await pending;
    expect(context.destroyed).toBe(true);
    expect(app.ticker.count).toBe(0);
    if (method === 'cancel') {
      anim.cancel();
      expect(anim.container.children).toHaveLength(0);
      expect(anim.container.visible).toBe(false);
      const next = anim.play(RESULT, 0, 1);
      runToCompletion();
      await next;
    }
  });

  it('leaves one ticker callback when a new roll supersedes an old one', async () => {
    const first = anim.play(RESULT, 0, 1);
    const oldCard = anim.container.children[0];
    const second = anim.play(RESULT, 0, 1);
    await first;
    expect(oldCard.destroyed).toBe(true);
    expect(app.ticker.count).toBe(1);
    runToCompletion();
    await second;
  });

  it('releases the caller if a die fails to redraw', async () => {
    const pending = anim.play(RESULT, 0, 1);
    const error = new Error('failed to draw');
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(anim.container.children[2], 'clear').mockImplementationOnce(() => {
      throw error;
    });
    app.ticker.advance();
    await pending;
    expect(log).toHaveBeenCalledWith(expect.stringContaining('tick error'), error);
    expect(app.ticker.count).toBe(0);
    expect(anim.container.children).toHaveLength(0);
  });

  it.each([{ success: true }, { ...RESULT, defenderRoll: { values: [7], total: 7 } }])(
    'aborts a pending roll on malformed input',
    async invalid => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const pending = anim.play(RESULT, 0, 1);
      await anim.play(invalid, 0, 1);
      await pending;
      expect(app.ticker.count).toBe(0);
      expect(anim.container.visible).toBe(false);
      expect(warn).toHaveBeenCalledOnce();
    }
  );
});
