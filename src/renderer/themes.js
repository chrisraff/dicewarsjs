// Dashes distinguish potential attacks from solid selections. Both have a
// contrasting rim so the overlay survives light, dark and color-blind seats.
export const THEMES = {
  dark: {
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
    borderColor: 0x302946,
    highlightColor: 0xffcd29,
    highlightFrom: 0xffffff,
    candidateAttacker: 0xffffff,
    candidateTarget: 0xffeda6,
    candidateHalo: 0x1a1a2e,
    uiOverlayBg: 'rgba(240, 240, 245, 0.9)',
    uiPanelBg: '#f4f4fa',
    uiText: '#1a1a2e',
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
