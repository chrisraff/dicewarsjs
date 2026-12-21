import { getTheme } from '../renderer/themes.js';

/** The first-paint rules in index.html use this same palette. */
export const VAR_MAP = {
  '--ui-overlay-bg': 'uiOverlayBg',
  '--ui-panel-bg': 'uiPanelBg',
  '--ui-text': 'uiText',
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

export function applyThemeVars(themeName) {
  const theme = getTheme(themeName);
  const { style } = document.documentElement;
  for (const [cssVar, key] of Object.entries(VAR_MAP)) {
    style.setProperty(cssVar, theme[key]);
  }
  // Match native widgets and mobile browser chrome to the page.
  style.setProperty('color-scheme', theme.colorScheme);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme.bodyBg);
}
