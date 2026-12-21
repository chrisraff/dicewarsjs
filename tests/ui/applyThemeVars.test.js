// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { applyThemeVars, VAR_MAP } from '../../src/ui/applyThemeVars.js';
import { THEMES } from '../../src/renderer/themes.js';

const indexHtml = readFileSync('index.html', 'utf8');

it('seeds the dark palette, page background and browser chrome before JS loads', () => {
  const seeds = [...indexHtml.matchAll(/(--ui-[\w-]+):\s*([^;]+);/g)];
  expect(seeds.map(m => m[1]).sort()).toEqual(Object.keys(VAR_MAP).sort());
  for (const [, cssVar, value] of seeds) {
    expect(value).toBe(THEMES.dark[VAR_MAP[cssVar]]);
  }
  expect(indexHtml).toMatch(/:root\s*\{[^}]*color-scheme:\s*dark;/);
  expect(indexHtml).toMatch(/body\s*\{[^}]*background: var\(--ui-body-bg\)/);
  expect(indexHtml).toContain(`<meta name="theme-color" content="${THEMES.dark.bodyBg}"`);
});

it('switches the entire palette and native widgets, falling back to dark for an unknown theme', () => {
  const meta = document.createElement('meta');
  meta.name = 'theme-color';
  document.head.appendChild(meta);
  for (const name of ['dark', 'light', 'unknown']) {
    const theme = THEMES[name] ?? THEMES.dark;
    applyThemeVars(name);
    const { style } = document.documentElement;
    for (const [cssVar, key] of Object.entries(VAR_MAP)) {
      expect(theme[key]).toBeTruthy();
      expect(style.getPropertyValue(cssVar)).toBe(theme[key]);
    }
    expect(style.getPropertyValue('color-scheme')).toBe(name === 'light' ? 'light' : 'dark');
    expect(meta.content).toBe(theme.bodyBg);
  }
});
