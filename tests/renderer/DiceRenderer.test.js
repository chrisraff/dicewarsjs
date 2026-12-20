// @vitest-environment jsdom
/**
 * Exercise real Pixi objects and resource lifetimes. Only the bitmap painter is
 * stubbed because jsdom has no CanvasRenderingContext2D or image decoder.
 */
import { Container } from 'pixi.js';
import { DiceRenderer } from '../../src/renderer/DiceRenderer.js';
import { STACK_BOX, stackArt } from '../../src/renderer/stackArt.js';
import { MIN_STACK_WIDTH } from '../../src/renderer/stackLayout.js';
import { MAX_DICE } from '../../src/engine/constants.js';
import { PLAYER_COLORS } from '../../src/renderer/constants.js';

const state = {
  grid: { width: 8, height: 7 },
  areas: [
    null,
    { centerCell: 0, owner: 0, dice: 3, size: 7 },
    { centerCell: 15, owner: 0, dice: 3, size: 10 },
    { centerCell: 24, owner: 2, dice: 8, size: 9 },
  ],
};
function land(x, y, half = 45) {
  const center = { x, y };
  const left = x - half;
  const right = x + half;
  const top = y - half;
  const bottom = y + half;
  return {
    center,
    stackCenter: center,
    size: 8,
    outline: [left, top, right, top, right, bottom, left, bottom],
  };
}
const geometry = [null, land(60, 76), land(200, 76), land(60, 210)];
const bounds = { left: 0, top: 0, width: 260, height: 286 };
const desktop = { width: 760, height: 460 };

let renderer;
let ctx;
let fonts;
let sheet;

beforeEach(() => {
  fonts = Object.getOwnPropertyDescriptor(document, 'fonts');
  ctx = {
    setTransform() {},
    clearRect() {},
    beginPath() {},
    moveTo() {},
    arc() {},
    ellipse() {},
    drawImage: vi.fn(),
    transform: vi.fn(),
    fill() {},
    stroke() {},
    strokeText: vi.fn(),
    fillText: vi.fn(),
  };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx);
  sheet = { complete: true, naturalWidth: 1024 };
  vi.stubGlobal(
    'Image',
    vi.fn(() => sheet)
  );
});

afterEach(() => {
  if (!renderer.container.destroyed) renderer.destroy();
  if (fonts) Object.defineProperty(document, 'fonts', fonts);
  else delete document.fonts;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function mount(mode = 'dice') {
  renderer = new DiceRenderer(new Container());
  renderer.setDiceDisplayMode(mode);
  renderer.setScale(1, 1, desktop, bounds);
  renderer.drawAll(state, geometry);
  return renderer.container.children;
}

describe('DiceRenderer', () => {
  it('paints each unique owner/count once and leaves unchanged sprites alone', () => {
    const [first, second, third] = mount('angled');
    expect(first.texture).toBe(second.texture);
    expect(first.texture).not.toBe(third.texture);
    expect(ctx.fillText.mock.calls.map(call => call[0])).toEqual(['3', '8']);

    renderer.drawAll(state, geometry);
    expect(ctx.fillText).toHaveBeenCalledTimes(2);
    const next = structuredClone(state);
    next.areas[1].dice = 1;
    renderer.drawAll(next, geometry);
    expect(renderer.container.children).toEqual([first, second, third]);
    expect(first.texture).not.toBe(second.texture);
    expect(ctx.fillText).toHaveBeenCalledTimes(3);
    expect(ctx.fillText).toHaveBeenLastCalledWith('1', expect.any(Number), expect.any(Number));

    next.areas[1].owner = 2;
    next.areas[1].dice = 8;
    renderer.drawAll(next, geometry);
    expect(first.texture).toBe(third.texture);
    expect(ctx.fillText).toHaveBeenCalledTimes(3);
  });

  it('falls back to true hex centers including the odd row offset', () => {
    const [first, second] = mount('angled');
    expect(first.position.x).toBe(geometry[1].center.x);
    expect(second.position.y).toBe(geometry[2].center.y);
    renderer.drawAll(state);
    expect(first.position.x).toBe(13.5);
    expect(first.position.y).toBe(9);
    expect(second.position.x).toBe(216);
    expect(second.position.y).toBe(27);
  });

  it('releases stale sprites on smaller maps and skips unowned, empty and water areas', () => {
    const sprites = [...mount()];
    const partial = structuredClone(state);
    partial.areas[1].size = 0;
    partial.areas[2].owner = -1;
    partial.areas.pop();
    renderer.drawAll(partial, geometry);
    expect(renderer.container.children).toHaveLength(0);
    expect(sprites.every(sprite => sprite.destroyed)).toBe(true);
    partial.areas[1].size = 10;
    partial.areas[1].dice = 0;
    renderer.drawAll(partial, geometry);
    expect(renderer.container.children).toHaveLength(0);
  });

  it('dims only pieces outside the group and preserves it across repaints', () => {
    const sprites = mount();
    renderer.setGroup([1, 3]);
    expect(sprites.map(sprite => sprite.alpha)).toEqual([1, 0.46, 1]);
    renderer.drawAll({ ...state, areas: [null] });
    renderer.drawAll(state, geometry);
    expect(sprites.map(sprite => sprite.alpha)).toEqual([1, 0.46, 1]);
    renderer.setGroup(null);
    expect(sprites.map(sprite => sprite.alpha)).toEqual([1, 1, 1]);
  });

  it('preserves the center and aspect ratio at non-uniform zoom, without repainting', () => {
    const [first] = mount('angled');
    const { unit } = stackArt(3, 0, false, 'angled');
    renderer.setScale(0.38, 0.52);
    expect(first.scale.x * 0.38 * unit).toBeCloseTo(20);
    expect(first.scale.y * 0.52 * unit).toBeCloseTo(20);
    expect(first.position.x).toBe(geometry[1].center.x);
    expect(first.position.y).toBe(geometry[1].center.y);
    renderer.setScale(0);
    expect(first.scale.x * 0.38 * unit).toBeCloseTo(20);
    expect(ctx.fillText).toHaveBeenCalledTimes(2);
  });

  it('keeps all front dice planted at a common scale through captures and reinforcements', () => {
    const sprites = mount();
    const plan = renderer._plan;
    const game = structuredClone(state);
    const width = sprites[0].scale.x;
    for (let count = 1; count <= MAX_DICE; count++) {
      game.areas[1].dice = count;
      game.areas[1].owner = count % 2;
      renderer.drawAll(game, geometry);
      expect(renderer._plan).toBe(plan);
      for (const [id, { sprite, art }] of renderer._pieces) {
        expect(sprite.scale.x).toBe(width);
        expect(sprite.scale.y).toBe(width);
        const bottom = art.tiles.at(-Math.min(4, game.areas[id].dice));
        expect(sprite.x + bottom.x * width).toBeCloseTo(plan.bases[id].x);
        expect(sprite.y + bottom.y * width).toBeCloseTo(plan.bases[id].y);
      }
    }

    renderer.setColorBlindMode(true);
    renderer.drawAll(state, geometry);
    expect(renderer._plan).toBe(plan);
    renderer.drawAll(state, [null, land(70, 76), ...geometry.slice(2)]);
    expect(renderer._plan).not.toBe(plan);
    expect(renderer._plan.bases[1].x).toBeGreaterThan(plan.bases[1].x);
  });

  it('hits the painted silhouette after scaling, excluding shadows and padding', () => {
    const [first, second, tall] = mount();
    renderer.setScale(0.38, 0.52);
    const hit = (sprite, x, y) =>
      renderer.hitTest(sprite.x + sprite.scale.x * x, sprite.y + sprite.scale.y * y);
    ctx.getImageData = vi.fn((left, top, width, height) => {
      const data = new Uint8ClampedArray(width * height * 4);
      const mark = (x, y, alpha) => {
        const px = Math.floor(((x - STACK_BOX.x) * width) / STACK_BOX.width);
        const py = Math.floor(((y - STACK_BOX.y) * height) / STACK_BOX.height);
        data[(py * width + px) * 4 + 3] = alpha;
      };
      mark(0, 0, 255);
      mark(0, -25.8, 255);
      mark(20.2, 30.2, 89);
      return { data };
    });

    expect(renderer.hitTest(-100, -100)).toBe(0);
    expect(ctx.getImageData).not.toHaveBeenCalled();
    expect(hit(first, 0, 0)).toBe(1);
    expect(hit(second, 0, 0)).toBe(2);
    expect(ctx.getImageData).toHaveBeenCalledOnce();
    expect(hit(tall, 0, -25.8)).toBe(3);
    expect(hit(tall, 20.2, 30.2)).toBe(0);
    expect(hit(tall, -22, 0)).toBe(0);
    expect(ctx.getImageData).toHaveBeenCalledTimes(2);

    renderer.setDiceDisplayMode('number');
    renderer.drawAll(state, geometry);
    expect(hit(first, 0, 0)).toBe(1);
    expect(ctx.getImageData).toHaveBeenCalledTimes(3);
  });

  it('repaints only on actual display changes and frees both textures and sources', () => {
    const [first] = mount('angled');
    const original = first.texture;
    const source = first.texture.source;
    renderer.setDiceDisplayMode('number');
    renderer.drawAll(state, geometry);
    expect(original.destroyed).toBe(true);
    expect(source.destroyed).toBe(true);
    const badge = first.texture;
    expect(ctx.fillText).toHaveBeenCalledTimes(4);
    renderer.setDiceDisplayMode('number');
    renderer.drawAll(state, geometry);
    expect(first.texture).toBe(badge);
    renderer.setColorBlindMode(true);
    renderer.drawAll(state, geometry);
    expect(badge.destroyed).toBe(true);
    expect(ctx.fillText).toHaveBeenCalledTimes(6);
    const last = first.texture;
    renderer.destroy();
    expect(first.destroyed).toBe(true);
    expect(last.destroyed).toBe(true);
  });

  it('bounds the cache across repeated matches with every possible stack', () => {
    const all = PLAYER_COLORS.flatMap((color, owner) =>
      Array.from({ length: MAX_DICE }, (_, i) => ({ owner, dice: i + 1, size: 8, centerCell: 0 }))
    );
    for (let pass = 0; pass < 2; pass++) {
      if (!pass) mount('face-on');
      for (const area of all) renderer.drawAll({ areas: [null, area] }, geometry);
    }
    renderer.drawAll({ areas: [null, { ...all[0], owner: 8 }, { ...all[0], owner: 9 }] }, geometry);
    expect(ctx.fillText).toHaveBeenCalledTimes(PLAYER_COLORS.length * MAX_DICE);
  });
});

describe('responsive board pieces', () => {
  const phone = { width: 366, height: 510 };
  const landscape = { width: 590, height: 228 };

  it('switches on the available CSS space, including resize with unchanged zoom', () => {
    const [first, , third] = mount();
    const original = first.texture;
    expect(ctx.drawImage).toHaveBeenCalledTimes(3 + 8);
    expect(ctx.fillText).not.toHaveBeenCalled();
    renderer.setScale(1, 1, phone);
    expect(original.destroyed).toBe(true);
    expect(ctx.fillText.mock.calls.map(call => call[0])).toEqual(['3', '8']);
    const angled = third.texture;
    renderer.setScale(0.6, 0.7, landscape);
    expect(third.texture).toBe(angled);
    renderer.setScale(0.6, 0.7, desktop);
    expect(angled.destroyed).toBe(true);
    expect(ctx.drawImage).toHaveBeenCalledTimes(11 + 2 + 11);
    expect(ctx.fillText).toHaveBeenCalledTimes(2);
  });

  it.each(['stacks', 'angled', 'face-on', 'number'])(
    'keeps a manual %s choice through resize and returns to Auto on demand',
    mode => {
      const [first] = mount(mode);
      const texture = first.texture;
      renderer.setScale(0.4, 0.55, phone);
      renderer.setScale(1, 1, desktop);
      expect(first.texture).toBe(texture);
      expect(ctx.drawImage).toHaveBeenCalledTimes(
        mode === 'stacks' ? 11 : mode === 'number' ? 0 : 2
      );
      expect(ctx.fillText).toHaveBeenCalledTimes(mode === 'stacks' ? 0 : 2);
      if (mode === 'number') expect(Image).not.toHaveBeenCalled();
      renderer.setDiceDisplayMode('dice');
      renderer.drawAll(state, geometry);
      expect(first.texture === texture).toBe(mode === 'stacks');
      expect(ctx.drawImage.mock.calls.at(-1)[2]).toBe(0);
    }
  );

  it('uses angled counts on the whole board when a narrow land makes stacks too small', () => {
    const sprites = mount();
    const narrow = [null, land(60, 76, 12), ...geometry.slice(2)];
    renderer.drawAll(state, narrow);
    for (const { art } of renderer._pieces.values()) {
      expect(art.tiles).toHaveLength(1);
      expect(art.label.slope).toBeGreaterThan(0);
    }
    expect(new Set(sprites.map(s => s.scale.x)).size).toBe(1);

    renderer.setDiceDisplayMode('stacks');
    renderer.drawAll(state, narrow);
    expect(renderer._plan.width).toBeLessThan(MIN_STACK_WIDTH);
    expect(renderer._pieces.get(3).art.tiles).toHaveLength(8);
    expect(new Set(sprites.map(s => s.scale.x)).size).toBe(1);

    renderer.setDiceDisplayMode('dice');
    renderer.drawAll(state, narrow);
    expect(renderer._pieces.get(3).art.tiles).toHaveLength(1);
    renderer.setScale(2, 2, desktop);
    expect(renderer._plan.width).toBeGreaterThanOrEqual(MIN_STACK_WIDTH);
    expect(renderer._pieces.get(3).art.tiles).toHaveLength(8);
  });

  it('keeps all piles in proportion on stretched maps and reuses their textures', () => {
    const sprites = mount();
    const previous = sprites.map(sprite => sprite.texture);
    const plan = renderer._plan;
    renderer.setScale(0.74, 0.96, desktop);
    expect(renderer._plan).not.toBe(plan);
    const { width } = renderer._plan;
    for (const [i, sprite] of sprites.entries()) {
      expect(sprite.texture).toBe(previous[i]);
      const { art } = renderer._pieces.get(i + 1);
      expect(sprite.scale.x * art.unit * 0.74).toBeCloseTo(width);
      expect(sprite.scale.y * art.unit * 0.96).toBeCloseTo(width);
    }
  });

  it('keeps distinct hit masks for partial rear columns and drops stale masks on a style change', () => {
    const game = structuredClone(state);
    game.areas[1].dice = 5;
    game.areas[2].dice = 7;
    const [first, second] = mount();
    renderer.drawAll(game, geometry);
    ctx.getImageData = vi.fn((_x, _y, w, h) => ({ data: new Uint8Array(w * h * 4).fill(255) }));
    expect(renderer.hitTest(first.x, first.y)).toBe(1);
    expect(renderer.hitTest(second.x, second.y)).toBe(2);
    expect(ctx.getImageData).toHaveBeenCalledTimes(2);
    renderer.setScale(0.5, 0.5, phone);
    expect(renderer.hitTest(first.x, first.y)).toBe(1);
    expect(ctx.getImageData).toHaveBeenCalledTimes(3);
  });

  it('shows counts while loading and paints only the latest position, style and palette on arrival', () => {
    sheet.complete = false;
    const [first] = mount();
    const original = first.texture;
    expect(ctx.drawImage).not.toHaveBeenCalled();
    expect(ctx.fillText).toHaveBeenCalledTimes(2);
    renderer.setDiceDisplayMode('face-on');
    renderer.setColorBlindMode(true);
    const next = structuredClone(state);
    next.areas[1].dice = 6;
    next.areas[1].owner = 1;
    renderer.drawAll(next, geometry);
    sheet.complete = true;
    sheet.onload();
    expect(original.destroyed).toBe(true);
    expect(ctx.drawImage).toHaveBeenCalledTimes(3);
    expect(ctx.drawImage.mock.calls[0].slice(0, 5)).toEqual([sheet, 128, 640, 128, 128]);
    expect(ctx.fillText.mock.calls.slice(-3).map(call => call[0])).toEqual(['6', '3', '8']);
    expect(ctx.transform).toHaveBeenLastCalledWith(1, 0, 0, 1, 0, expect.any(Number));
  });

  it('keeps plain counts when the artwork fails and disconnects callbacks on teardown', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    sheet.naturalWidth = 0;
    mount();
    sheet.onerror();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Using numbers'));
    expect(ctx.drawImage).not.toHaveBeenCalled();
    expect(ctx.fillText).toHaveBeenCalledTimes(2);
    renderer.destroy();
    expect(sheet.onload).toBeNull();
    expect(sheet.onerror).toBeNull();
  });
});

describe('dice artwork retries', () => {
  let sheets;
  let now;
  let warn;

  beforeEach(() => {
    sheets = [];
    now = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal(
      'Image',
      vi.fn(() => {
        const image = { complete: false, naturalWidth: 0 };
        sheets.push(image);
        return image;
      })
    );
  });

  function fail(image) {
    image.complete = true;
    image.onerror();
  }

  it('retries a failed sheet on a later draw and leaves number mode once it arrives', () => {
    mount();
    expect(sheets).toHaveLength(1);
    const [first] = sheets;
    fail(first);
    expect(first.onload).toBeNull();
    expect(first.onerror).toBeNull();
    expect(warn).toHaveBeenLastCalledWith(expect.stringContaining('Will retry'));

    // Draws during the pause keep the numbers without a new request.
    renderer.drawAll(state, geometry);
    expect(sheets).toHaveLength(1);

    now += 2000;
    renderer.drawAll(state, geometry);
    expect(sheets).toHaveLength(2);
    // An in-flight retry is not duplicated by further draws.
    renderer.drawAll(state, geometry);
    expect(sheets).toHaveLength(2);
    expect(ctx.drawImage).not.toHaveBeenCalled();

    const [, second] = sheets;
    const [piece] = renderer.container.children;
    const numbers = piece.texture;
    second.complete = true;
    second.naturalWidth = 1024;
    second.onload();
    expect(numbers.destroyed).toBe(true);
    expect(ctx.drawImage).toHaveBeenCalled();
    expect(ctx.drawImage.mock.calls[0][0]).toBe(second);
  });

  it('retries after a style change away from numbers', () => {
    mount('number');
    expect(sheets).toHaveLength(0);
    renderer.setDiceDisplayMode('angled');
    renderer.drawAll(state, geometry);
    fail(sheets[0]);
    now += 2000;
    renderer.setDiceDisplayMode('stacks');
    renderer.drawAll(state, geometry);
    expect(sheets).toHaveLength(2);
  });

  it('stops requesting after the capped number of failures', () => {
    mount();
    for (let attempt = 1; attempt <= 3; attempt++) {
      expect(sheets).toHaveLength(attempt);
      fail(sheets.at(-1));
      now += 60_000;
      renderer.drawAll(state, geometry);
    }
    expect(sheets).toHaveLength(3);
    expect(warn).toHaveBeenLastCalledWith(expect.not.stringContaining('Will retry'));
    renderer.setDiceDisplayMode('angled');
    now += 60_000;
    renderer.drawAll(state, geometry);
    expect(sheets).toHaveLength(3);
    expect(ctx.drawImage).not.toHaveBeenCalled();
    expect(ctx.fillText).toHaveBeenCalled();
  });

  it('makes one request per draw even when the error fires synchronously', () => {
    vi.stubGlobal(
      'Image',
      vi.fn(() => {
        const image = { complete: false, naturalWidth: 0 };
        Object.defineProperty(image, 'src', {
          set() {
            this.complete = true;
            this.onerror();
          },
        });
        sheets.push(image);
        return image;
      })
    );
    mount();
    expect(sheets).toHaveLength(1);
    renderer.drawAll(state, geometry);
    renderer.setScale(0.8, 0.8, desktop, bounds);
    expect(sheets).toHaveLength(1);
    expect(ctx.fillText).toHaveBeenCalled();
  });
});

describe('dice numeral font loading', () => {
  it('upgrades fallback text in place after the font arrives', async () => {
    document.fonts = { load: () => Promise.resolve([{}]) };
    const [first] = mount('angled');
    const before = first.texture;
    const update = vi.spyOn(before.source, 'update');
    expect(ctx.font).toContain('bold');
    await Promise.resolve();
    expect(ctx.font).toContain('Lilita One');
    expect(first.texture).toBe(before);
    expect(update).toHaveBeenCalledOnce();
    expect(ctx.fillText).toHaveBeenCalledTimes(4);
  });

  it('does not touch destroyed resources if the font loads after teardown', async () => {
    document.fonts = { load: () => Promise.resolve([{}]) };
    mount('angled');
    renderer.destroy();
    await Promise.resolve();
    expect(ctx.fillText).toHaveBeenCalledTimes(2);
  });

  it('keeps legible fallback text if the font fails to load', async () => {
    const error = new Error('font unavailable');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    document.fonts = { load: () => Promise.reject(error) };
    mount('angled');
    await Promise.resolve();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('system font'), error);
    expect(ctx.font).toContain('bold');
    expect(ctx.fillText).toHaveBeenCalledTimes(2);
  });
});
