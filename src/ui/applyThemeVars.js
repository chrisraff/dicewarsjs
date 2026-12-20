/**
 * Apply Theme to the DOM
 *
 * Writes the active theme's palette to CSS custom properties on the document
 * root so every Preact screen can reference them via `var(--ui-*)`. This is the
 * single mechanism for theming the DOM/UI overlay — new screens inherit the
 * theme automatically just by using the variables, with no per-screen wiring.
 *
 * It also sets the two things a CSS variable cannot reach, because nothing in
 * our own stylesheets paints them: the root's `color-scheme` (the tone the
 * browser draws native widgets in) and `<meta name="theme-color">` (the tone
 * the browser tints its own chrome around the page with).
 *
 * The PixiJS renderer (the game board) is themed separately via
 * `GameRenderer.setTheme()`, since it draws to a canvas rather than the DOM.
 *
 * @module ui/applyThemeVars
 */

import { getTheme } from '../renderer/themes.js';

/** The first-paint rules in index.html use this same palette. */
export const VAR_MAP = {
  '--ui-overlay-bg': 'uiOverlayBg',
  '--ui-panel-bg': 'uiPanelBg',
  '--ui-text': 'uiText',
  '--ui-accent': 'uiAccent',
  '--ui-border-strong': 'uiBorderStrong',
  '--ui-body-bg': 'bodyBg',
  '--ui-danger': 'uiDanger',
  '--ui-scrim': 'uiScrim',
  '--ui-table-ocean': 'uiTableOcean',
  '--ui-table-surface': 'uiTableSurface',
  '--ui-table-base': 'uiTableBase',
  '--ui-table-muted': 'uiTableMuted',
  '--ui-table-accent': 'uiTableAccent',
  '--ui-table-gold': 'uiTableGold',
  '--ui-table-rim': 'uiTableRim',
};

/**
 * Convert a `#rrggbb` hex color to an `rgba()` string with the given alpha.
 * Returns the input unchanged if it isn't a 6-digit hex.
 *
 * @param {string} hex
 * @param {number} alpha
 * @returns {string}
 */
export function hexToRgba(hex, alpha) {
  const match = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!match) return hex;
  const int = parseInt(match[1], 16);
  const r = (int >> 16) & 255;
  const g = (int >> 8) & 255;
  const b = int & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/**
 * Apply a theme's palette as CSS custom properties, set the root's
 * `color-scheme`, and sync the page background and the browser-chrome tint.
 * Safe to call repeatedly (e.g. on every preference change).
 *
 * @param {string} themeName - 'dark' | 'light' (falls back to dark)
 * @param {{ root?: HTMLElement, body?: HTMLElement }} [targets] - Override the
 *   target elements (defaults to document root + body); used by tests.
 */
export function applyThemeVars(themeName, { root, body } = {}) {
  const theme = getTheme(themeName);
  const el = root || (typeof document !== 'undefined' ? document.documentElement : null);
  if (!el) return;

  for (const [cssVar, key] of Object.entries(VAR_MAP)) {
    el.style.setProperty(cssVar, theme[key]);
  }
  // Derive the flagged-row tint from the same ink as its warning badge.
  el.style.setProperty('--ui-danger-soft', hexToRgba(theme.uiDanger, 0.1));

  const bodyEl = body || (typeof document !== 'undefined' ? document.body : null);
  if (bodyEl) bodyEl.style.background = theme.bodyBg;

  /*
   * Not a custom property but a real one, so it is set directly and stays out
   * of VAR_MAP: it is what tells the browser to draw the native widgets we
   * don't style ourselves — the Custom-difficulty `<select>` popup on the title
   * screen, scrollbars — in the theme's tone instead of always-light defaults.
   */
  el.style.setProperty('color-scheme', theme.colorScheme);

  /*
   * Mobile browsers tint their own chrome (address bar, task switcher) from
   * `<meta name="theme-color">`, so it has to follow the theme too or the
   * surround stays dark around the light theme. Looked up in the root's own
   * document, so a fake root can never retint the real page. A missing meta is
   * skipped rather than treated as a failure: index.html's tag is pinned by
   * this module's test (tests/ui/applyThemeVars.test.js), so its absence means
   * a test fixture, not a regression.
   */
  const doc = el.ownerDocument;
  const themeColorMeta = doc.querySelector('meta[name="theme-color"]');
  if (themeColorMeta) themeColorMeta.setAttribute('content', theme.bodyBg);
}
