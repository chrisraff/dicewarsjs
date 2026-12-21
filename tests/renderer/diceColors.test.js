import { MAX_DICE } from '../../src/engine/constants.js';
import { PLAYER_COLORS_CSS, COLORBLIND_PLAYER_COLORS_CSS } from '../../src/renderer/constants.js';
import { STACK_BOX, stackArt, stackColors } from '../../src/renderer/stackArt.js';
import { BACK_COLUMNS, countWidth } from '../../src/renderer/stackLayout.js';
import { contrast, relativeLuminance } from '../helpers/contrast.js';

it.each([true, false])('cycles the palette in ten-seat replays (color-blind %s)', colorBlind => {
  for (const owner of [8, 9]) {
    expect(stackColors(owner, colorBlind)).toEqual(stackColors(owner - 8, colorBlind));
  }
});

describe('Tabletop dice palettes', () => {
  const seats = [false, true].flatMap(colorBlind =>
    PLAYER_COLORS_CSS.map((_, owner) => [owner, colorBlind])
  );

  it.each(seats)(
    'seat %i, color-blind %s keeps the pips and count clear against each face',
    (owner, colorBlind) => {
      const { top, front, ink } = stackColors(owner, colorBlind);
      const { label } = stackArt(4, owner, colorBlind, 'angled');
      // The label has its own darker outline, including on the amber and yellow seats.
      expect(contrast(label.fill, label.stroke)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(label.fill, front)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(top, ink)).toBeGreaterThanOrEqual(3);
      expect(relativeLuminance(top)).toBeGreaterThan(relativeLuminance(front));
      expect(relativeLuminance(front)).toBeGreaterThan(relativeLuminance(ink));
      if (!colorBlind) expect(top).toBe(PLAYER_COLORS_CSS[owner]);
      const badge = stackArt(4, owner, colorBlind, 'number');
      expect(contrast(badge.label.fill, badge.badge.fill)).toBeGreaterThanOrEqual(4.5);
    }
  );

  it('uses a light top for the black seat on the Wong board', () => {
    const black = COLORBLIND_PLAYER_COLORS_CSS.indexOf('#000000');
    expect(contrast(stackColors(black, true).top, '#000000')).toBeGreaterThan(10);
  });
});

describe('stack artwork', () => {
  const counts = Array.from({ length: MAX_DICE }, (_, i) => i + 1);
  // Only piles above four dice have a rear column.
  const columns = BACK_COLUMNS.flatMap((_, index) =>
    (index ? counts.slice(4) : counts).map(count => [count, index])
  );
  it.each(columns)(
    'shows %i whole dice in columns of at most four with offset %i',
    (count, index) => {
      const { tiles, shadows, width, height, label, base } = stackArt(
        count,
        0,
        false,
        'stacks',
        index
      );
      expect(tiles.at(-Math.min(count, 4))).toEqual({ x: base.x, y: base.y });
      expect(tiles).toHaveLength(count);
      expect(label).toBeNull();
      expect(new Set(tiles.map(({ x, y }) => `${x},${y}`)).size).toBe(count);
      expect(tiles.filter(t => t.x >= 0)).toHaveLength(Math.min(count, 4));
      expect(tiles.filter(t => t.x < 0)).toHaveLength(Math.max(count - 4, 0));
      expect(shadows).toHaveLength(count > 4 ? 2 : 1);
      expect(width / 2).toBeLessThanOrEqual(-STACK_BOX.x);
      expect(height / 2).toBeLessThanOrEqual(-STACK_BOX.y);
      for (const { x, y, rx, ry } of shadows) {
        expect(x + rx).toBeLessThanOrEqual(STACK_BOX.x + STACK_BOX.width);
        expect(y + ry).toBeLessThanOrEqual(STACK_BOX.y + STACK_BOX.height);
      }
    }
  );

  it.each(['stacks', 'angled', 'face-on'])(
    'addresses the %s view in each half of the sheet',
    mode => {
      for (const owner of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]) {
        const normal = stackArt(8, owner, false, mode);
        const wong = stackArt(8, owner, true, mode);
        expect(normal.row).toBe(['stacks', 'angled', 'face-on'].indexOf(mode));
        expect(wong.row).toBe(normal.row + 3);
        expect(wong.col).toBe(owner % 8);
        expect(normal.col).toBe(wong.col);
      }
    }
  );

  it('centers and levels the face-on count while aligning the angled count to its face', () => {
    const angled = stackArt(8, 0, false, 'angled');
    const flat = stackArt(8, 0, false, 'face-on');
    expect(angled.tiles).toHaveLength(1);
    expect(flat.tiles).toHaveLength(1);
    expect(angled.label.x).toBeLessThan(0);
    expect(angled.label.slope).toBeGreaterThan(0);
    expect(flat.label).toMatchObject({ x: 0, slope: 0 });
  });

  it('bounds the desired piece size for desktop, portrait, and very short windows', () => {
    expect(countWidth(2)).toBe(44);
    expect(countWidth(1)).toBe(36);
    expect(countWidth(0.35, 0.5)).toBe(20);
    expect(countWidth(0.5, 0.2)).toBeLessThan(19);
  });
});
