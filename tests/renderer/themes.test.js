import { THEMES } from '../../src/renderer/themes.js';
import {
  PLAYER_COLORS,
  PLAYER_COLORS_CSS,
  COLORBLIND_PLAYER_COLORS,
  COLORBLIND_PLAYER_COLORS_CSS,
} from '../../src/renderer/constants.js';
import { VAR_MAP } from '../../src/ui/applyThemeVars.js';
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

// Include the aliases tabletop.css puts on :root.
function tableVars(name) {
  const vars = customProperties('tabletop', ':root');
  for (const [cssVar, key] of Object.entries(VAR_MAP)) vars[cssVar] = THEMES[name][key];
  return vars;
}

// Follow the cascade of the base table and its theme and palette overrides.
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

it.each(Object.keys(THEMES))('distinguishes %s board hints from seats and selection', name => {
  const { candidateAttacker, candidateTarget, highlightColor } = THEMES[name];
  expect(new Set([candidateAttacker, candidateTarget, highlightColor]).size).toBe(3);
  const seats = [...PLAYER_COLORS, ...COLORBLIND_PLAYER_COLORS];
  for (const hint of [candidateAttacker, candidateTarget]) {
    expect(hint).toEqual(expect.any(Number));
    expect(seats).not.toContain(hint);
  }
});

describe('opaque Tabletop panels', () => {
  const seats = [...PLAYER_COLORS_CSS, ...COLORBLIND_PLAYER_COLORS_CSS];

  it.each(Object.keys(THEMES))('keeps dense text readable over every seat in %s mode', name => {
    const t = THEMES[name];
    for (const panel of [t.uiPanelBg, t.uiTableBase, t.uiTableSurface]) {
      expect(parseColor(panel).a).toBe(1);
      for (const ink of [t.uiText, t.uiTableMuted]) {
        expect(contrast(ink, panel)).toBeGreaterThanOrEqual(WCAG.AA_TEXT);
      }
    }
    expect(contrast(t.uiBorderStrong, t.uiPanelBg)).toBeGreaterThanOrEqual(WCAG.AA_NON_TEXT);
  });

  it.each(Object.keys(THEMES))(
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

  it.each(Object.keys(THEMES))(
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
        const attributes = name === 'light' ? ['[data-light]'] : [];
        if (palette === COLORBLIND_PLAYER_COLORS_CSS) attributes.push('[data-wong]');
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

  const CHIP = ".home-choices button[aria-pressed='true']";
  it.each(Object.keys(THEMES))('keeps the selected home chip legible in the %s theme', name => {
    const vars = { ...tableVars(name), ...customProperties('home', '.dw-home') };
    if (name === 'light') Object.assign(vars, customProperties('home', '.dw-home[data-light]'));
    const ink = resolveColor(declaredOnce('home', CHIP, 'color'), vars);
    const fill = resolveColor(declaredOnce('home', CHIP, 'background'), vars);
    expect(fill.a).toBe(1);
    expect(contrast(ink, fill)).toBeGreaterThanOrEqual(WCAG.AA_TEXT);
  });
});
