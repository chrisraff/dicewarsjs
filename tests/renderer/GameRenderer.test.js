// @vitest-environment jsdom
import './mockApplication.js';
import { Application, Ticker } from 'pixi.js';
import { createGame } from '../../src/engine/index.js';
import { GameRenderer } from '../../src/renderer/GameRenderer.js';
import {
  BASE_HEIGHT,
  HUD_BAR_HEIGHT,
  COLORBLIND_PLAYER_COLORS,
} from '../../src/renderer/constants.js';
import { THEMES } from '../../src/renderer/themes.js';
import { stubCanvas } from './fixtures.js';

let renderer;
let canvas;
let ctx;
const prefs = { colorBlindMode: true, diceDisplayMode: 'number', theme: 'light' };
const game = createGame({ seed: 221, playerCount: 2 });
const ids = game.areas.filter(a => a.size).map(a => a.id);

beforeEach(async () => {
  ctx = stubCanvas();
  canvas = document.createElement('canvas');
  renderer = new GameRenderer();
  const ready = renderer.init(canvas);
  renderer.setPreferences(prefs);
  await ready;
});
afterEach(() => {
  renderer.destroy();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('uses startup preferences on the first board and changes styles without drawing stale dice', () => {
  expect(canvas.style.touchAction).toBe('manipulation');
  const draw = vi.spyOn(renderer.hexGrid, 'redrawTerritory');
  renderer.drawMap(game);
  expect(renderer.hexGrid._theme).toBe(THEMES.light);
  expect(ctx.fillText).toHaveBeenCalled();
  const [piece] = renderer.dice.container.children;
  const original = piece.texture;
  const changed = structuredClone(game);
  changed.areas[ids[0]].dice = 8;
  renderer.update(game, changed);
  const active = piece.texture;
  renderer.setPreferences(prefs);
  expect(piece.texture).toBe(active);
  vi.stubGlobal(
    'Image',
    vi.fn(() => ({ complete: true, naturalWidth: 1024 }))
  );
  ctx.fillText.mockClear();
  const manual = { ...prefs, diceDisplayMode: 'face-on' };
  renderer.setPreferences(manual);
  expect(original.destroyed).toBe(true);
  expect(ctx.fillText.mock.calls.some(([text]) => text === '8')).toBe(true);
  expect(ctx.drawImage).toHaveBeenCalled();
  draw.mockClear();
  renderer.setPreferences({ ...manual, theme: 'unknown' });
  expect(renderer.hexGrid._theme).toBe(THEMES.dark);
  expect(draw).toHaveBeenCalled();
  draw.mockClear();
  renderer.setPreferences({ ...manual, theme: 'dark' });
  expect(draw).not.toHaveBeenCalled();
});

it('suspends drawing on the title while the real ticker finishes effects', () => {
  const app = renderer.app;
  const events = [];
  app.ticker = new Ticker();
  app.render = () => events.push('draw');
  app.ticker.add(app.render, app);
  app.ticker.addOnce(() => events.push('finish'));
  renderer.setRendering(false);
  renderer.setRendering(false);
  app.ticker.update(1);
  expect(events).toEqual(['finish']);
  expect(app.ticker.count).toBe(0);
  renderer.setRendering(true);
  renderer.setRendering(true);
  app.ticker.addOnce(() => events.push('update'));
  app.ticker.update(20);
  expect(events).toEqual(['finish', 'update', 'draw']);
  app.ticker.destroy();
});

it('resizes Pixi before fitting the backdrop and releases the window listener', () => {
  const { app, root } = renderer;
  app.resize = vi.fn(() => {
    app.screen = { width: 1200, height: 900 };
  });
  window.dispatchEvent(new Event('resize'));
  expect(root.scale.x).toBeCloseTo((900 - HUD_BAR_HEIGHT) / BASE_HEIGHT);
  renderer.destroy();
  window.dispatchEvent(new Event('resize'));
  expect(app.resize).toHaveBeenCalledOnce();
});

it('propagates startup failures and rejects drawing before initialization', async () => {
  const broken = new GameRenderer();
  const err = new Error('no context');
  vi.spyOn(Application.prototype, 'init').mockRejectedValueOnce(err);
  await expect(broken.init(canvas)).rejects.toBe(err);
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  for (let i = 0; i < 2; i++) {
    broken.drawMap(game);
    broken.update(game, game);
  }
  expect(warn).toHaveBeenCalledTimes(2);
  expect(broken.hitTest(10, 15)).toBe(0);
});

describe('mounted playing viewport', () => {
  let rect;
  let element;
  let map;
  beforeEach(() => {
    rect = { left: 18, top: 76, width: 645, height: 420 };
    element = { getBoundingClientRect: vi.fn(() => rect) };
    renderer.hexGrid.bounds = { left: -3, top: 6, width: 984, height: 754 };
    map = renderer.hexGrid.container;
    map.scale.set(0.84);
    map.x = 3;
    map.y = 44;
  });

  it.each([
    [18, 76, 645, 420],
    [10, 156, 370, 396],
    [8, 36, 534, 195],
    [90, 80, 1231, 785],
  ])(
    'centers in the open rectangle (%i,%i,%i,%i) and inverts both scales for input',
    (left, top, width, height) => {
      rect = { left, top, width, height };
      renderer.setBoardViewport(element);
      const {
        root,
        hexGrid: { bounds },
      } = renderer;
      expect(root.scale.x).not.toBeCloseTo(root.scale.y);
      const screen = (x, y) => [
        root.x + root.scale.x * (map.x + map.scale.x * x),
        root.y + root.scale.y * (map.y + map.scale.y * y),
      ];
      const [x1, y1] = screen(bounds.left, bounds.top);
      const [x2, y2] = screen(bounds.left + bounds.width, bounds.top + bounds.height);
      expect(x1).toBeGreaterThanOrEqual(left - 0.01);
      expect(y1).toBeGreaterThanOrEqual(top - 0.01);
      expect(x2).toBeLessThanOrEqual(left + width + 0.01);
      expect(y2).toBeLessThanOrEqual(top + height + 0.01);
      expect(x1 + x2).toBeCloseTo(2 * left + width);
      expect(y1 + y2).toBeCloseTo(2 * top + height);
      const land = vi.spyOn(renderer.hexGrid, 'hitTest');
      renderer.hitTest(...screen(132, 141));
      const [x, y] = land.mock.calls[0];
      expect(x).toBeCloseTo(132);
      expect(y).toBeCloseTo(141);
      expect(renderer.dice._scaleX).toBeCloseTo(root.scale.x * map.scale.x);
      expect(renderer.dice._scaleY).toBeCloseTo(root.scale.y * map.scale.y);
    }
  );

  it('tracks board and roll slots through resize and releases both on exit', () => {
    const observe = vi.fn();
    const unobserve = vi.fn();
    const disconnect = vi.fn();
    let resize;
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(fn) {
          resize = fn;
          Object.assign(this, { observe, unobserve, disconnect });
        }
      }
    );
    const place = vi.spyOn(renderer.battle, 'setViewport');
    const slot = {
      getBoundingClientRect: () => ({ ...rect, top: rect.top + rect.height, height: 76 }),
    };
    renderer.setBoardViewport(element);
    expect(observe).toHaveBeenCalledWith(element);
    expect(element.getBoundingClientRect).toHaveBeenCalledOnce();
    expect(canvas.classList.contains('dw-in-play')).toBe(true);
    const oldX = renderer.root.x;
    rect = { ...rect, left: rect.left + 12 };
    resize();
    expect(renderer.root.x).toBeCloseTo(oldX + 12);
    expect(place).toHaveBeenLastCalledWith(rect);
    renderer.setRollViewport(slot);
    expect(observe).toHaveBeenCalledWith(slot);
    rect = { ...rect, height: rect.height + 150 };
    resize();
    expect(place).toHaveBeenLastCalledWith(slot.getBoundingClientRect(), true);
    renderer.setRollViewport(null);
    expect(unobserve).toHaveBeenCalledWith(slot);
    expect(place).toHaveBeenLastCalledWith(rect);
    renderer.setBoardViewport(null);
    expect(disconnect).toHaveBeenCalledOnce();
    expect(canvas.classList.contains('dw-in-play')).toBe(false);
    expect(place).toHaveBeenLastCalledWith(null);
    expect(renderer.root.scale.x).toBeCloseTo((BASE_HEIGHT - HUD_BAR_HEIGHT) / BASE_HEIGHT);
  });

  it('gives a visible stack priority over the land or water behind it', () => {
    const dice = vi.spyOn(renderer.dice, 'hitTest').mockReturnValueOnce(8).mockReturnValue(0);
    const land = vi.spyOn(renderer.hexGrid, 'hitTest').mockReturnValueOnce(3).mockReturnValue(0);
    expect(renderer.hitTest(140, 120)).toBe(8);
    expect(land).not.toHaveBeenCalled();
    expect(renderer.hitTest(140, 120)).toBe(3);
    expect(land.mock.calls[0]).toEqual(dice.mock.calls[1]);
    expect(renderer.hitTest(0, 0)).toBe(0);
  });
});

it('dims the same land and pieces in group view and restores both', () => {
  renderer.drawMap(game);
  renderer.setAttackPreview(null, { ids: [ids[0]], links: [] }, false);
  const pieces = renderer.dice.container.children;
  const land = renderer.hexGrid._territoryGfx;
  expect(land[ids[0]].alpha).toBe(1);
  expect(pieces[0].alpha).toBe(1);
  expect(land[ids[1]].alpha).toBeLessThan(1);
  expect(pieces[1].alpha).toBeLessThan(1);
  renderer.setAttackPreview(null, null, true);
  expect(land[ids[1]].alpha).toBe(1);
  expect(pieces[1].alpha).toBe(1);
});

it('restores a resized board after a shake while particles and reinforcements finish', async () => {
  renderer.drawMap(game);
  const { app, hexGrid, root } = renderer;
  const { ticker } = app;
  vi.spyOn(Math, 'random').mockReturnValue(0.75);
  const shake = renderer.screenShake(3, 200);
  await renderer.screenShake(3, 200);
  const flash = renderer.animateReinforcements([{ areaId: ids[0] }]);
  renderer.playParticleEffect(ids[0], 1);
  const particle = hexGrid.container.children.at(-1);
  expect(particle.position).toMatchObject(hexGrid.centers[ids[0]]);
  expect(particle.context.instructions[0].data.style.color).toBe(COLORBLIND_PLAYER_COLORS[1]);
  expect(ticker.count).toBe(3);
  ticker.advance(80);
  expect(particle.alpha).toBeLessThan(1);
  app.screen = { width: 400, height: 800 };
  window.dispatchEvent(new Event('resize'));
  const origin = [root.x, root.y];
  ticker.advance(80);
  expect([root.x, root.y]).not.toEqual(origin);
  ticker.advance(100);
  await Promise.all([shake, flash]);
  expect([root.x, root.y]).toEqual(origin);
  expect(ticker.count).toBe(1);
  ticker.advance(240);
  expect(particle.destroyed).toBe(true);
  expect(ticker.count).toBe(0);
});

it('cleans up the victory burst before handing back the winning turn', async () => {
  const {
    hexGrid,
    app: { ticker },
  } = renderer;
  const count = hexGrid.container.children.length;
  const win = renderer.playCelebration();
  expect(hexGrid.container.children.length).toBeGreaterThan(count);
  ticker.advance(500);
  expect(hexGrid.container.children).toHaveLength(count);
  ticker.advance(999);
  expect(ticker.count).toBe(1);
  ticker.advance(1);
  await win;
  expect(ticker.count).toBe(0);
});

it('releases the remaining burst if cleaning up one particle fails', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const {
    hexGrid,
    app: { ticker },
  } = renderer;
  const count = hexGrid.container.children.length;
  const win = renderer.playCelebration();
  const particles = hexGrid.container.children.slice(count);
  vi.spyOn(particles[0], 'destroy').mockImplementationOnce(() => {
    throw new Error('disposed');
  });
  ticker.advance(1500);
  await win;
  expect(warn).toHaveBeenCalledOnce();
  expect(hexGrid.container.children).toHaveLength(count);
  expect(particles.slice(1).every(p => p.destroyed)).toBe(true);
  particles[0].destroy();
  expect(ticker.count).toBe(0);
});
