/**
 * Theme Definitions
 *
 * Dark and light theme color palettes for both the PixiJS renderer
 * and the Preact UI overlay.
 *
 * Every key but `colorScheme` is a color. That one is the CSS `color-scheme`
 * keyword the DOM layer hands to the browser for the widgets the page does not
 * paint itself — the `<select>` popup, scrollbars, focus rings — which default
 * to a light styling that looks pasted-in over the dark theme.
 *
 * @module renderer/themes
 */

// Dashes distinguish potential attacks from solid selections. Both have a
// contrasting rim so the overlay survives light, dark and color-blind seats.
export const THEMES = {
  dark: {
    bgColor: 0x1a1a2e,
    borderColor: 0x181635,
    highlightColor: 0xffda48,
    highlightFrom: 0xfffcf0,
    candidateAttacker: 0xffffff,
    candidateTarget: 0xfffce9,
    candidateHalo: 0x231c42,
    uiOverlayBg: 'rgba(0, 0, 0, 0.75)',
    // The daily error banner needs an opaque surface over every seat color.
    uiPanelBg: '#12122a',
    uiText: '#ffffff',
    uiAccent: '#e94560',
    // Keep control outlines stronger than hairlines between surfaces.
    uiBorderStrong: '#6f6f6f',
    bodyBg: '#1a1a2e',
    // Error messages use separate reds to stay readable on each panel.
    uiDanger: '#e5534b',
    uiScrim: 'rgba(16, 16, 32, 0.68)',
    uiTableOcean: '#413f79',
    uiTableSurface: '#322f50',
    uiTableBase: '#23223e',
    uiTableMuted: '#c6c0de',
    uiTableAccent: '#d2bfff',
    uiTableGold: '#ffda55',
    uiTableRim: '#666088',
    colorScheme: 'dark',
  },
  light: {
    bgColor: 0xe8e8f0,
    borderColor: 0x302946,
    highlightColor: 0xffcd29,
    highlightFrom: 0xffffff,
    candidateAttacker: 0xffffff,
    candidateTarget: 0xffeda6,
    candidateHalo: 0x1a1a2e,
    uiOverlayBg: 'rgba(240, 240, 245, 0.9)',
    /* The opaque panel surface; see the dark theme's note. A shade above the
       page so the panel edge reads without leaning on the border alone. */
    uiPanelBg: '#f4f4fa',
    uiText: '#1a1a2e',
    uiAccent: '#c0283d',
    /* The control edge, cast for the pale panel; see the dark theme's note. */
    uiBorderStrong: '#767676',
    bodyBg: '#e8e8f0',
    uiDanger: '#a92d1c',
    uiScrim: 'rgba(244, 244, 250, 0.7)',
    uiTableOcean: '#c6daf5',
    uiTableSurface: '#fdfbff',
    uiTableBase: '#e9e5fb',
    uiTableMuted: '#544d6a',
    uiTableAccent: '#5d359e',
    uiTableGold: '#825000',
    uiTableRim: '#8882a3',
    colorScheme: 'light',
  },
};

/**
 * Get theme object by name, falling back to dark.
 * @param {string} name
 * @returns {typeof THEMES.dark}
 */
export function getTheme(name) {
  return THEMES[name] || THEMES.dark;
}
