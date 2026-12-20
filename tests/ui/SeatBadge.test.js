// @vitest-environment jsdom
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { SeatBadge } from '../../src/ui/tabletopIcons.jsx';
import { PLAYER_COLORS_CSS, COLORBLIND_PLAYER_COLORS_CSS } from '../../src/renderer/constants.js';
import { contrast, WCAG } from '../helpers/contrast.js';

describe.each([
  ['default', false, PLAYER_COLORS_CSS],
  ['color-blind', true, COLORBLIND_PLAYER_COLORS_CSS],
])('SeatBadge (%s)', (_name, colorBlind, palette) => {
  it('pairs every seat with a distinct readable symbol beside its name', () => {
    const root = document.createElement('div');
    const shapes = new Set();
    for (const [id, color] of palette.entries()) {
      act(() => render(h(SeatBadge, { id, colorBlind }), root));
      const badge = root.firstElementChild;
      expect(badge.style.getPropertyValue('--seat')).toBe(color);
      expect(badge.getAttribute('aria-hidden')).toBe('true');
      expect(badge.textContent).toBe('');
      const path = badge.querySelector('path').getAttribute('d');
      expect(path).toBeTruthy();
      shapes.add(path);
      expect(contrast(badge.style.color, color)).toBeGreaterThanOrEqual(WCAG.AA_NON_TEXT);
    }
    expect(shapes.size).toBe(palette.length);
    act(() => render(null, root));
  });
});
