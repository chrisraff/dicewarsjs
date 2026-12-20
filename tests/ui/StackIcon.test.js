// @vitest-environment jsdom
import { h, render } from 'preact';
import { StackIcon } from '../../src/ui/StackIcon.jsx';
import { sheetURL, stackColors } from '../../src/renderer/stackArt.js';

it.each([
  [1, 4, false, 'angled', 1],
  [7, 8, true, 'face-on', 5],
  [9, 1, true, 'angled', 4],
])(
  'shows the numbered face for seat %i and count %i (color-blind %s, %s)',
  (owner, count, colorBlind, mode, row) => {
    const host = document.createElement('div');
    render(h(StackIcon, { count, owner, colorBlind, mode }), host);
    const svg = host.querySelector('svg');
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(svg.hasAttribute('width')).toBe(false);
    expect(svg.hasAttribute('height')).toBe(false);
    const label = svg.querySelector('text');
    expect(label.textContent).toBe(String(count));
    expect(label.getAttribute('stroke')).toBe(stackColors(owner, colorBlind).ink);
    const tile = svg.querySelector('image');
    expect(tile.getAttribute('href')).toBe(sheetURL);
    expect(tile.parentNode.getAttribute('viewBox')).toBe(`${owner % 8} ${row} 1 1`);
    render(null, host);
  }
);

it('shows actual dice in the stacks sample and a plain count in the number sample', () => {
  const host = document.createElement('div');
  render(h(StackIcon, { count: 5, owner: 0, mode: 'stacks' }), host);
  expect(host.querySelectorAll('image')).toHaveLength(5);
  expect(host.querySelectorAll('ellipse')).toHaveLength(2);
  expect(host.querySelector('text')).toBeNull();
  render(h(StackIcon, { count: 5, owner: 0, mode: 'number' }), host);
  expect(host.querySelector('image')).toBeNull();
  expect(host.querySelector('circle').getAttribute('fill')).toBe(stackColors(0, false).ink);
  expect(host.textContent).toBe('5');
  render(null, host);
});
