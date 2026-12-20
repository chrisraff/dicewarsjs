// @vitest-environment jsdom
import { computeBoardLayout, GameRenderer } from '../../src/renderer/GameRenderer.js';
import { BASE_WIDTH, BASE_HEIGHT, HUD_BAR_HEIGHT } from '../../src/renderer/constants.js';

vi.mock('pixi.js', async importOriginal => {
  const actual = await importOriginal();
  class MockContainer {
    constructor() {
      this.scale = {
        x: 1,
        y: 1,
        set: (s, y = s) => {
          this.scale.x = s;
          this.scale.y = y;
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

    addChildAt(child, index) {
      this.children.splice(index, 0, child);
    }
    removeChild() {}
    destroy() {}
  }
  class MockApplication {
    constructor() {
      this.stage = new MockContainer();
      this.screen = { width: BASE_WIDTH, height: BASE_HEIGHT };
      this.canvas = null;
      this.ticker = { add() {}, remove() {} };
    }

    async init({ canvas }) {
      this.canvas = canvas;
    }
    resize() {}
    destroy() {}
  }
  return { ...actual, Application: MockApplication, Container: MockContainer };
});

/** A short window, where the board is height-bound and a reservation decides the scale. */
const SHORT = { screenWidth: 390, screenHeight: 400 };
/** A phone in portrait: width-bound, so only the centering can carry a reservation. */
const TALL = { screenWidth: 390, screenHeight: 844 };

describe('computeBoardLayout', () => {
  it('fills the window when nothing is reserved', () => {
    const layout = computeBoardLayout(SHORT);
    expect(layout.scale).toBeCloseTo(Math.min(390 / BASE_WIDTH, 400 / BASE_HEIGHT));
    expect(layout.y).toBeCloseTo((400 - BASE_HEIGHT * layout.scale) / 2);
  });

  /*
   * The case the reservation exists for: a height-bound board and a panel above
   * it. Without the top band the board is scaled to the whole window and its
   * top edge is drawn under the panel.
   */
  it('shrinks a height-bound board by the band above it', () => {
    const reserved = computeBoardLayout({ ...SHORT, topReserve: 92, bottomReserve: 50 });
    const unreserved = computeBoardLayout({ ...SHORT, bottomReserve: 50 });

    expect(reserved.scale).toBeLessThan(unreserved.scale);
    expect(reserved.scale).toBeCloseTo((400 - 92 - 50) / BASE_HEIGHT);
  });

  it('starts the board below the band above it, never under it', () => {
    for (const window of [SHORT, TALL]) {
      const layout = computeBoardLayout({ ...window, topReserve: 92, bottomReserve: 50 });
      expect(layout.y).toBeGreaterThanOrEqual(92);
      // ...and stops above the band below it.
      expect(layout.y + BASE_HEIGHT * layout.scale).toBeLessThanOrEqual(
        window.screenHeight - 50 + 0.5
      );
    }
  });

  /* On a portrait phone the board is width-bound, so the scale is the same
     whatever the panel costs and the reservation shows up as centering alone. */
  it('centers a width-bound board inside the band the reservations leave', () => {
    const layout = computeBoardLayout({ ...TALL, topReserve: 92, bottomReserve: 50 });
    const band = 844 - 92 - 50;

    expect(layout.scale).toBeCloseTo(390 / BASE_WIDTH);
    expect(layout.y).toBeCloseTo(92 + (band - BASE_HEIGHT * layout.scale) / 2);
    expect(layout.x).toBeCloseTo(0);
  });

  /* A window shorter than its own chrome still has to produce a drawable board. */
  it('keeps the scale positive when the chrome is taller than the window', () => {
    const layout = computeBoardLayout({
      screenWidth: 390,
      screenHeight: 100,
      topReserve: 92,
      bottomReserve: 80,
    });
    expect(layout.scale).toBeGreaterThan(0);
    expect(Number.isFinite(layout.y)).toBe(true);
  });
});
describe('mounted playing viewport', () => {
  let renderer;
  let element;
  let map;
  let rect;

  beforeEach(async () => {
    renderer = new GameRenderer();
    await renderer.init(document.createElement('canvas'));
    element = document.createElement('div');
    rect = { left: 18, top: 76, width: 645, height: 420 };
    element.getBoundingClientRect = () => rect;
    renderer.hexGrid.bounds = { left: -3, top: 6, width: 984, height: 754 };
    map = renderer.hexGrid.container;
    map.scale.set(0.84);
    map.x = 3;
    map.y = 44;
  });
  afterEach(() => {
    renderer.destroy();
    vi.unstubAllGlobals();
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
      const local = renderer.screenToMap(...screen(132, 141));
      expect(local.x).toBeCloseTo(132);
      expect(local.y).toBeCloseTo(141);
      expect(renderer.dice._scaleX).toBeCloseTo(root.scale.x * map.scale.x);
      expect(renderer.dice._scaleY).toBeCloseTo(root.scale.y * map.scale.y);
    }
  );

  it('repositions the board and battle panel on a grid change and detaches on exit', () => {
    const observe = vi.fn();
    const disconnect = vi.fn();
    let deliver;
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback) {
          deliver = callback;
        }
        observe = observe;
        disconnect = disconnect;
      }
    );
    const battle = vi.spyOn(renderer.battle, 'setViewport');
    renderer.setBoardViewport(element);
    expect(observe).toHaveBeenCalledWith(element);
    expect(renderer.app.canvas.classList.contains('dw-in-play')).toBe(true);
    const oldX = renderer.root.x;
    rect = { ...rect, left: rect.left + 12 };
    deliver();
    expect(renderer.root.x).toBeCloseTo(oldX + 12);
    expect(battle).toHaveBeenLastCalledWith(rect);
    renderer.setBoardViewport(null);
    expect(disconnect).toHaveBeenCalledOnce();
    expect(renderer.app.canvas.classList.contains('dw-in-play')).toBe(false);
    expect(battle).toHaveBeenLastCalledWith(null);
    expect(renderer.root.scale.x).toBeCloseTo((BASE_HEIGHT - HUD_BAR_HEIGHT) / BASE_HEIGHT);
  });

  it('follows the below-board roll slot through resize and releases it on settlement', () => {
    const unobserve = vi.fn();
    let deliver;
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback) {
          deliver = callback;
        }
        observe() {}
        unobserve = unobserve;
        disconnect() {}
      }
    );
    const place = vi.spyOn(renderer.battle, 'setViewport');
    const slot = {
      getBoundingClientRect: () => ({ ...rect, top: rect.top + rect.height, height: 76 }),
    };
    renderer.setBoardViewport(element);
    renderer.setRollViewport(slot);
    expect(place).toHaveBeenLastCalledWith(slot.getBoundingClientRect(), true);
    rect = { ...rect, height: rect.height + 150 };
    deliver();
    expect(place).toHaveBeenLastCalledWith(slot.getBoundingClientRect(), true);
    renderer.setRollViewport(null);
    expect(unobserve).toHaveBeenCalledWith(slot);
    expect(place).toHaveBeenLastCalledWith(rect);
  });

  it('gives a visible stack priority over the territory or water behind it', () => {
    const dice = vi.spyOn(renderer.dice, 'hitTest').mockReturnValueOnce(8).mockReturnValue(0);
    const land = vi.spyOn(renderer.hexGrid, 'hitTest').mockReturnValueOnce(3).mockReturnValue(0);
    expect(renderer.hitTest(140, 120)).toBe(8);
    expect(land).not.toHaveBeenCalled();
    expect(renderer.hitTest(140, 120)).toBe(3);
    expect(land.mock.calls[0]).toEqual(dice.mock.calls[1]);
    expect(renderer.hitTest(0, 0)).toBe(0);
  });

  it('dims matching layers in group view and restores them together', () => {
    const group = { ids: [2], links: [] };
    const paint = vi.spyOn(renderer.hexGrid, 'setAttackPreview');
    const pieces = vi.spyOn(renderer.dice, 'setGroup');
    renderer.setAttackPreview(null, group, false);
    expect(paint).toHaveBeenCalledWith(null, group, false);
    expect(pieces).toHaveBeenLastCalledWith([2]);
    renderer.setAttackPreview(null, null, true);
    expect(pieces).toHaveBeenLastCalledWith(null);
  });
});
