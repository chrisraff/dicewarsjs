// @vitest-environment jsdom
/**
 * Theme definitions tests
 */

import { stackColors } from '../../src/renderer/stackArt.js';
import { THEMES, getTheme } from '../../src/renderer/themes.js';
import {
  PLAYER_COLORS,
  PLAYER_COLORS_CSS,
  COLORBLIND_PLAYER_COLORS,
  COLORBLIND_PLAYER_COLORS_CSS,
} from '../../src/renderer/constants.js';
import { contrast, parseColor, surface, WCAG } from '../helpers/contrast.js';

describe('themes', () => {
  /*
   * -----------------------------------------------------------------------
   * THEMES constant
   * -----------------------------------------------------------------------
   */

  it('exports dark and light themes', () => {
    expect(THEMES.dark).toBeDefined();
    expect(THEMES.light).toBeDefined();
  });

  it('dark and light themes have identical key sets', () => {
    const darkKeys = Object.keys(THEMES.dark).sort();
    const lightKeys = Object.keys(THEMES.light).sort();
    expect(darkKeys).toEqual(lightKeys);
  });

  it('themes contain required renderer properties', () => {
    for (const name of ['dark', 'light']) {
      const theme = THEMES[name];
      expect(typeof theme.bgColor).toBe('number');
      expect(typeof theme.borderColor).toBe('number');
      expect(typeof theme.highlightColor).toBe('number');
      expect(typeof theme.highlightFrom).toBe('number');
      // Board-hint colors: both themes must define all three, or the hint
      // layer paints `undefined` into a stroke on one of them.
      expect(typeof theme.candidateAttacker).toBe('number');
      expect(typeof theme.candidateTarget).toBe('number');
      expect(typeof theme.candidateHalo).toBe('number');
      // ...and they must be distinguishable from each other and from the
      // selection ring they sit under.
      expect(theme.candidateAttacker).not.toBe(theme.candidateTarget);
      expect(theme.candidateAttacker).not.toBe(theme.highlightColor);
      expect(theme.candidateTarget).not.toBe(theme.highlightColor);
    }
  });

  it('board-hint colors are not seat colors in either palette', () => {
    /*
     * A hint outline must never be mistakable for a territory's owner. The
     * halo is exempt: it is a rim under the bright core, never a mark of its
     * own, and black is both a color-blind seat and the only rim dark enough
     * to work on the dark theme.
     */
    const seats = [...PLAYER_COLORS, ...COLORBLIND_PLAYER_COLORS];
    for (const name of ['dark', 'light']) {
      const theme = THEMES[name];
      expect(seats).not.toContain(theme.candidateAttacker);
      expect(seats).not.toContain(theme.candidateTarget);
    }
  });

  it('themes contain required UI properties', () => {
    for (const name of ['dark', 'light']) {
      const theme = THEMES[name];
      expect(typeof theme.uiTableBase).toBe('string');
      expect(typeof theme.uiText).toBe('string');
      expect(typeof theme.uiAccent).toBe('string');
      expect(typeof theme.bodyBg).toBe('string');
      // Not a color: the keyword that themes the browser's own native widgets,
      // so it has to be one the browser actually understands.
      expect(['dark', 'light']).toContain(theme.colorScheme);
    }
  });

  /*
   * -----------------------------------------------------------------------
   * getTheme
   * -----------------------------------------------------------------------
   */

  it('returns dark theme for "dark"', () => {
    expect(getTheme('dark')).toBe(THEMES.dark);
  });

  it('returns light theme for "light"', () => {
    expect(getTheme('light')).toBe(THEMES.light);
  });

  it('falls back to dark theme for unknown name', () => {
    expect(getTheme('nonexistent')).toBe(THEMES.dark);
  });

  it('falls back to dark theme for undefined', () => {
    expect(getTheme(undefined)).toBe(THEMES.dark);
  });
});

describe('the bordered-control edge (--ui-border-strong)', () => {
  it.each(['dark', 'light'])('clears 3:1 on the panel in the %s theme', name => {
    const t = THEMES[name];
    expect(contrast(t.uiBorderStrong, t.uiPanelBg)).toBeGreaterThanOrEqual(WCAG.AA_NON_TEXT);
  });
});

describe('opaque Tabletop panels', () => {
  const seats = [...PLAYER_COLORS_CSS, ...COLORBLIND_PLAYER_COLORS_CSS];

  it.each(['dark', 'light'])('keeps dense text readable over every seat in %s mode', name => {
    const t = THEMES[name];
    for (const panel of [t.uiPanelBg, t.uiTableBase, t.uiTableSurface]) {
      expect(parseColor(panel).a).toBe(1);
      for (const seat of seats) {
        const background = surface(seat, panel);
        for (const ink of [t.uiText, t.uiTableMuted]) {
          expect(contrast(ink, background)).toBeGreaterThanOrEqual(WCAG.AA_TEXT);
          expect(contrast(ink, background)).toBeCloseTo(contrast(ink, panel), 10);
        }
      }
    }
  });

  it.each(['dark', 'light'])(
    'keeps notices and daily submission errors legible in %s mode',
    name => {
      const t = THEMES[name];
      for (const seat of seats) {
        expect(contrast(t.uiText, surface(seat, t.uiOverlayBg))).toBeGreaterThanOrEqual(
          WCAG.AA_TEXT
        );
      }
      expect(contrast(t.uiDanger, t.uiPanelBg)).toBeGreaterThanOrEqual(WCAG.AA_TEXT);
    }
  );

  it.each(['dark', 'light'])(
    'distinguishes active tabs, settings and their labels in %s mode',
    name => {
      const t = THEMES[name];
      const accent = parseColor(t.uiTableAccent);
      const current = surface(t.uiTableBase, { ...accent, a: 0.17 });
      const setting = surface(t.uiTableBase, { ...accent, a: 0.13 });
      expect(contrast(t.uiText, current)).toBeGreaterThanOrEqual(WCAG.AA_TEXT);
      expect(contrast(t.uiTableGold, current)).toBeGreaterThanOrEqual(WCAG.AA_NON_TEXT);
      expect(contrast(accent, setting)).toBeGreaterThanOrEqual(WCAG.AA_TEXT);
      expect(contrast(accent, t.uiTableBase)).toBeGreaterThanOrEqual(WCAG.AA_TEXT);
    }
  );
});

describe('Tabletop contrast', () => {
  it.each(['dark', 'light'])(
    'keeps the dock, sidebar, and group count legible in %s mode',
    name => {
      const t = THEMES[name];
      for (const background of [t.uiTableBase, t.uiTableSurface, t.uiTableOcean]) {
        for (const ink of [t.uiText, t.uiTableMuted, t.uiTableAccent, t.uiTableGold]) {
          expect(contrast(ink, background)).toBeGreaterThanOrEqual(WCAG.AA_TEXT);
        }
      }
      for (const palette of [PLAYER_COLORS_CSS, COLORBLIND_PLAYER_COLORS_CSS]) {
        const weight = name === 'light' || palette === COLORBLIND_PLAYER_COLORS_CSS ? 0.28 : 0.45;
        for (const seat of palette) {
          // Same sRGB mix as the dock's seat name.
          const ink = surface(t.uiText, { ...parseColor(seat), a: weight });
          for (const background of [t.uiTableBase, t.uiTableSurface, t.uiTableOcean]) {
            expect(contrast(ink, background)).toBeGreaterThanOrEqual(WCAG.AA_TEXT);
          }
        }
      }
    }
  );

  it.each([true, false])(
    'keeps small stack numerals readable with color-blind mode %s',
    colorBlind => {
      PLAYER_COLORS.forEach((_, i) => {
        const { ink, front } = stackColors(i, colorBlind);
        expect(contrast('#ffffff', front)).toBeGreaterThanOrEqual(WCAG.AA_TEXT);
        expect(contrast('#ffffff', ink)).toBeGreaterThanOrEqual(WCAG.AA_TEXT);
      });
    }
  );
});
