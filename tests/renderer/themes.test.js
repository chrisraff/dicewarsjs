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
import { applyThemeVars } from '../../src/ui/applyThemeVars.js';
import { contrast, parseColor, surface, WCAG } from '../helpers/contrast.js';
import {
  customProperties,
  declaredOnce,
  gradientStops,
  resolveColor,
  rules,
  selectorList,
} from '../helpers/cssSheets.js';
import { FIXED_COLOR_PAIRS } from '../helpers/fixedColorPairs.js';

/*
 * The stylesheets carry weights and colours of their own on top of the theme
 * (#250). These read them, so a contrast pin re-measures whatever the CSS
 * really says instead of a copy of it.
 */

/** The `--ui-*` values applyThemeVars writes for a theme, captured from a stand-in root. */
function themeVars(name) {
  const out = {};
  const root = { style: { setProperty: (k, v) => (out[k] = v) }, ownerDocument: document };
  applyThemeVars(name, { root, body: document.createElement('div') });
  return out;
}

/** Theme variables plus the shared aliases tabletop.css puts on :root (--lilac, --sub, …). */
function tableVars(name) {
  return { ...themeVars(name), ...customProperties('tabletop', ':root') };
}

/** The `.dw-table` attributes each theme or palette switches on, as GameHUD sets them. */
const TABLE_ATTRIBUTES = { dark: [], light: ['[data-light]'] };
const COLOR_BLIND_ATTRIBUTE = '[data-wong]';

/**
 * The `--seat-tint` that applies to `.dw-table` carrying `attributes`: the
 * base rule, then every `.dw-table[attr]` / `.dw-table:is([a], [b])` override
 * whose attribute is present, in source order. A selector shape this does not
 * understand throws, so a restructure cannot quietly drop an override.
 */
function seatTint(attributes) {
  let tint = null;
  for (const { selectors, body, media } of rules('tabletop')) {
    if (media !== null || !/--seat-tint\s*:/.test(body)) continue;
    const [value] = body.match(/--seat-tint\s*:\s*([^;]+)/).slice(1);
    for (const selector of selectorList(selectors)) {
      let applies;
      if (selector === '.dw-table') applies = true;
      else {
        const is = /^\.dw-table:is\(([^)]*)\)$/.exec(selector);
        const plain = /^\.dw-table((?:\[[\w-]+\])+)$/.exec(selector);
        if (is) applies = selectorList(is[1]).some(attr => attributes.includes(attr));
        else if (plain) applies = plain[1].match(/\[[\w-]+\]/g).every(a => attributes.includes(a));
        else throw new Error(`seatTint: cannot read the --seat-tint selector "${selector}"`);
      }
      if (applies) tint = value.trim();
    }
  }
  if (tint === null) throw new Error('seatTint: tabletop.css declares no --seat-tint on .dw-table');
  return tint;
}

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
      // The tints as hubs.css and dialogs.css mix them, so a heavier tint re-runs these checks.
      const vars = tableVars(name);
      const tint = (sheet, selector) =>
        surface(t.uiTableBase, resolveColor(declaredOnce(sheet, selector, 'background'), vars));
      const current = tint('hubs', '.dw-tab[aria-current]');
      const setting = tint('dialogs', ".dw-set-opt[aria-pressed='true']");
      expect(contrast(t.uiText, current)).toBeGreaterThanOrEqual(WCAG.AA_TEXT);
      expect(contrast(t.uiTableGold, current)).toBeGreaterThanOrEqual(WCAG.AA_NON_TEXT);
      expect(contrast(accent, setting)).toBeGreaterThanOrEqual(WCAG.AA_TEXT);
      expect(contrast(accent, t.uiTableBase)).toBeGreaterThanOrEqual(WCAG.AA_TEXT);
    }
  );
});

describe('Tabletop contrast', () => {
  it('knows which .dw-table attributes every theme switches on', () => {
    expect(Object.keys(TABLE_ATTRIBUTES).sort()).toEqual(Object.keys(THEMES).sort());
  });

  it.each(Object.keys(THEMES))(
    'keeps the dock, sidebar, and group count legible in %s mode',
    name => {
      const t = THEMES[name];
      for (const background of [t.uiTableBase, t.uiTableSurface, t.uiTableOcean]) {
        for (const ink of [t.uiText, t.uiTableMuted, t.uiTableAccent, t.uiTableGold]) {
          expect(contrast(ink, background)).toBeGreaterThanOrEqual(WCAG.AA_TEXT);
        }
      }
      // The dock's seat name, mixed exactly as tabletop.css mixes it, with the
      // --seat-tint the stylesheet sets for this theme and palette.
      const seatInk = declaredOnce('tabletop', '.tt-player[data-target] .tt-name', 'color');
      for (const palette of [PLAYER_COLORS_CSS, COLORBLIND_PLAYER_COLORS_CSS]) {
        const attributes = [...TABLE_ATTRIBUTES[name]];
        if (palette === COLORBLIND_PLAYER_COLORS_CSS) attributes.push(COLOR_BLIND_ATTRIBUTE);
        const vars = { ...tableVars(name), '--seat-tint': seatTint(attributes) };
        for (const seat of palette) {
          const ink = resolveColor(seatInk, { ...vars, '--seat': seat });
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

/** Every opaque colour along a gradient: its stops and ten steps between each pair. */
function alongGradient(stops) {
  if (stops.length === 1) return stops;
  return stops.slice(1).flatMap((to, i) => {
    const from = stops[i];
    return Array.from({ length: 11 }, (_, step) => {
      const k = step / 10;
      const mix = c => from[c] + (to[c] - from[c]) * k;
      return { r: mix('r'), g: mix('g'), b: mix('b'), a: mix('a') };
    });
  });
}

describe('fixed-colour pairs in the stylesheets (#250)', () => {
  /*
   * These pairs never pass through a theme variable, so no theme test reaches
   * them. The colours are read from the CSS and resolved with no variables at
   * all: a pair that starts using one is no longer fixed, and fails here until
   * it is measured per theme instead.
   */
  it.each(FIXED_COLOR_PAIRS.map(pair => [pair.name, pair]))(
    'keeps the %s legible on its own colour',
    (_, { sheet, ink, paint, minimum }) => {
      const fg = resolveColor(declaredOnce(sheet, ink, 'color'));
      const backgrounds = alongGradient(gradientStops(declaredOnce(sheet, paint, 'background')));
      expect(backgrounds.length).toBeGreaterThan(0);
      for (const background of backgrounds) {
        expect(fg.a).toBe(1);
        expect(background.a).toBe(1);
        expect(contrast(fg, background)).toBeGreaterThanOrEqual(WCAG[minimum]);
      }
    }
  );

  /*
   * The pressed home chip (player count, map size, difficulty) sets its own
   * ink and fill per theme in home.css: a mix of the theme accent in dark, the
   * accent itself in light. Resolved through the same scopes TitleScreen
   * renders: `.dw-home`, plus `[data-light]` under the light theme.
   */
  const HOME_SCOPES = { dark: ['.dw-home'], light: ['.dw-home', '.dw-home[data-light]'] };
  const CHIP = ".home-choices button[aria-pressed='true']";

  it('knows the home scopes for every theme', () => {
    expect(Object.keys(HOME_SCOPES).sort()).toEqual(Object.keys(THEMES).sort());
  });

  it.each(Object.keys(THEMES))('keeps the selected home chip legible in the %s theme', name => {
    const vars = tableVars(name);
    for (const scope of HOME_SCOPES[name]) Object.assign(vars, customProperties('home', scope));
    const ink = resolveColor(declaredOnce('home', CHIP, 'color'), vars);
    const fill = resolveColor(declaredOnce('home', CHIP, 'background'), vars);
    expect(fill.a).toBe(1);
    expect(contrast(ink, fill)).toBeGreaterThanOrEqual(WCAG.AA_TEXT);
  });
});
