// @vitest-environment jsdom
/**
 * applyThemeVars tests
 *
 * Verifies the DOM theming bridge: the active theme's palette is written to CSS
 * custom properties (consumed by every screen via var(--ui-*)) and the page
 * background is synced. This is the single mechanism that keeps Arena,
 * Tournament, and every other screen in step with the theme preference.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { applyThemeVars, hexToRgba, VAR_MAP } from '../../src/ui/applyThemeVars.js';
import { THEMES } from '../../src/renderer/themes.js';

describe('hexToRgba', () => {
  it('converts a 6-digit hex color to rgba with the given alpha', () => {
    expect(hexToRgba('#e94560', 0.15)).toBe('rgba(233, 69, 96, 0.15)');
    expect(hexToRgba('#000000', 1)).toBe('rgba(0, 0, 0, 1)');
    expect(hexToRgba('#FFFFFF', 0.5)).toBe('rgba(255, 255, 255, 0.5)');
  });

  it('returns the input unchanged when it is not a 6-digit hex', () => {
    expect(hexToRgba('rgba(0,0,0,0.5)', 0.2)).toBe('rgba(0,0,0,0.5)');
    expect(hexToRgba('transparent', 0.2)).toBe('transparent');
    // 3-digit shorthand and missing-# are not 6-digit hex → passthrough.
    expect(hexToRgba('#fff', 0.2)).toBe('#fff');
    expect(hexToRgba('e94560', 0.2)).toBe('e94560');
  });
});

describe('applyThemeVars', () => {
  let root;
  let body;

  beforeEach(() => {
    root = document.createElement('div');
    body = document.createElement('div');
  });

  /*
   * Iterate VAR_MAP so the test stays in lockstep with the live mapping: a key
   * added to (or dropped from) VAR_MAP is automatically covered or flagged.
   */
  it.each(Object.entries(VAR_MAP))(
    'writes %s from the matching palette key for the dark theme',
    (cssVar, paletteKey) => {
      applyThemeVars('dark', { root, body });
      expect(root.style.getPropertyValue(cssVar)).toBe(THEMES.dark[paletteKey]);
    }
  );

  it('switches the variables when the light theme is applied', () => {
    applyThemeVars('light', { root, body });
    expect(root.style.getPropertyValue('--ui-text')).toBe(THEMES.light.uiText);
    expect(root.style.getPropertyValue('--ui-accent')).toBe(THEMES.light.uiAccent);
    expect(root.style.getPropertyValue('--ui-body-bg')).toBe(THEMES.light.bodyBg);
  });

  it('syncs the page background to the theme bodyBg', () => {
    applyThemeVars('light', { root, body });
    /*
     * jsdom normalizes the color (e.g. #e8e8f0 -> rgb(232, 232, 240)), so
     * compare against a reference element set to the same value.
     */
    const reference = document.createElement('div');
    reference.style.background = THEMES.light.bodyBg;
    expect(body.style.background).toBe(reference.style.background);
  });

  it('falls back to the dark theme for an unknown theme name', () => {
    applyThemeVars('not-a-theme', { root, body });
    expect(root.style.getPropertyValue('--ui-text')).toBe(THEMES.dark.uiText);
  });

  it('is a no-op (does not throw) when there is no root element', () => {
    /*
     * No `root` override and document.documentElement exists, so this still
     * applies; the guard only short-circuits in a truly DOM-less context.
     */
    expect(() => applyThemeVars('dark', {})).not.toThrow();
  });

  /*
   * `color-scheme` is a real CSS property rather than a --ui-* variable, so the
   * VAR_MAP-iterating tests above can't reach it — and it is the only thing
   * that themes the native widgets the page doesn't paint (the
   * Custom-difficulty <select> popup, scrollbars).
   */
  it.each([
    ['dark', 'dark'],
    ['light', 'light'],
    ['not-a-theme', 'dark'],
  ])('writes color-scheme for the %s theme', (name, expected) => {
    applyThemeVars(name, { root, body });
    expect(root.style.getPropertyValue('color-scheme')).toBe(expected);
  });

  /*
   * The meta lives in the real document head, not under the detached root the
   * other tests use, so these two add and remove one around the call.
   */
  it.each(['dark', 'light'])('tints the theme-color meta with the %s bodyBg', name => {
    const meta = document.createElement('meta');
    meta.setAttribute('name', 'theme-color');
    document.head.appendChild(meta);
    try {
      applyThemeVars(name, { root, body });
      expect(meta.getAttribute('content')).toBe(THEMES[name].bodyBg);
    } finally {
      meta.remove();
    }
  });

  it('does not throw when the page carries no theme-color meta', () => {
    expect(document.querySelector('meta[name="theme-color"]')).toBeNull();
    expect(() => applyThemeVars('dark', { root, body })).not.toThrow();
  });
});

describe('index.html first-paint :root defaults', () => {
  /*
   * Resolve from the repo root (vitest's cwd); import.meta.url is not a file:
   * URL under the jsdom environment, so fileURLToPath can't be used here.
   */
  const indexHtml = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8');

  /*
   * index.html hardcodes the dark palette in a :root block so the first paint
   * (before main.jsx runs) is themed. That duplicates THEMES.dark, so assert
   * the values actually agree — a future edit to themes.js that forgets
   * index.html fails CI here instead of silently shipping a stale first paint.
   * index.html's own comment points back at this describe as its guard.
   */
  it.each(Object.entries(VAR_MAP))('seeds %s with the dark-theme value', (cssVar, paletteKey) => {
    expect(indexHtml).toContain(`${cssVar}: ${THEMES.dark[paletteKey]};`);
  });

  it('seeds the same set of theme variables that runtime preferences update', () => {
    const properties = [...indexHtml.matchAll(/(--ui-[\w-]+):/g)].map(match => match[1]);
    expect(properties.sort()).toEqual([...Object.keys(VAR_MAP), '--ui-danger-soft'].sort());
  });

  it('declares color-scheme: dark so native widgets match the first paint', () => {
    expect(indexHtml).toMatch(/:root\s*\{[^}]*color-scheme:\s*dark;/);
  });

  it('carries a theme-color meta seeded with the dark bodyBg', () => {
    /* Collapse whitespace so a Prettier re-wrap of the tag doesn't fail this. */
    const collapsed = indexHtml.replace(/\s+/g, ' ');
    expect(collapsed).toContain(`<meta name="theme-color" content="${THEMES.dark.bodyBg}" />`);
  });
});

describe('every var(--ui-*) the UI reads is one applyThemeVars writes (#250)', () => {
  /*
   * A typo such as `var(--ui-table-surfce)` is valid CSS: the property quietly
   * falls back to its inherited or initial value and nothing throws. Since
   * #244 nearly every colour lives in src/ui/*.css, so scan the stylesheets as
   * well as the JS. The defined set is not restated here: it is whatever
   * applyThemeVars actually writes for each theme (VAR_MAP plus the derived
   * --ui-danger-soft), so the check follows the bridge as it changes. Anything
   * a stylesheet declares for itself as `--ui-x:` counts too. index.html's
   * first-paint block is not a source: it is pinned above to this same set,
   * and a variable defined only there would never follow a theme switch.
   */
  const UI_DIR = resolve(process.cwd(), 'src/ui');

  function sourceFiles(dir = UI_DIR) {
    return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return sourceFiles(path);
      return /\.(css|jsx?)$/.test(entry.name) ? [path] : [];
    });
  }

  /** Blank comments, keeping line numbers; `//` only outside CSS and after no colon. */
  function stripComments(source, path) {
    const blank = text => text.replace(/[^\n]/g, ' ');
    const out = source.replace(/\/\*[\s\S]*?\*\//g, blank);
    if (path.endsWith('.css')) return out;
    return out.replace(/(^|[^:\\])\/\/[^\n]*/gm, (m, lead) => lead + blank(m.slice(lead.length)));
  }

  /** Every `var(--ui-…)` in a source text, as `{ name, line }`. */
  function uiVarReferences(source) {
    return [...source.matchAll(/var\(\s*(--ui-[\w-]+)/g)].map(match => ({
      name: match[1],
      line: source.slice(0, match.index).split('\n').length,
    }));
  }

  /** What applyThemeVars writes for one theme, captured from a stand-in root. */
  function writtenVars(themeName) {
    const out = {};
    const root = {
      style: { setProperty: (name, value) => (out[name] = value) },
      ownerDocument: document,
    };
    applyThemeVars(themeName, { root, body: document.createElement('div') });
    return out;
  }

  const files = sourceFiles().sort();
  const sources = files.map(path => ({
    file: relative(UI_DIR, path),
    text: stripComments(readFileSync(path, 'utf8'), path),
  }));
  const declaredInCss = new Set(
    sources
      .filter(({ file }) => file.endsWith('.css'))
      .flatMap(({ text }) => [...text.matchAll(/(--ui-[\w-]+)\s*:/g)].map(m => m[1]))
  );
  const references = sources.flatMap(({ file, text }) =>
    uiVarReferences(text).map(ref => ({ ...ref, file }))
  );

  it('finds stylesheets and their theme variables to check', () => {
    expect(files.filter(path => path.endsWith('.css')).length).toBeGreaterThan(5);
    expect(references.filter(({ file }) => file.endsWith('.css')).length).toBeGreaterThan(50);
  });

  it.each(Object.keys(THEMES))('defines every referenced --ui-* variable in the %s theme', name => {
    const written = writtenVars(name);
    const undefinedRefs = references
      .filter(({ name: cssVar }) => {
        if (declaredInCss.has(cssVar)) return false;
        const value = written[cssVar];
        return typeof value !== 'string' || value === '' || value === 'undefined';
      })
      .map(({ name: cssVar, file, line }) => `${cssVar} (${file}:${line})`);
    expect(undefinedRefs).toEqual([]);
  });

  it('reports a misspelt variable with its file and line', () => {
    const source = [
      '.a {',
      '  color: var(--ui-text);',
      '  background: var(--ui-table-surfce);',
      '}',
    ];
    const written = writtenVars('dark');
    const found = uiVarReferences(source.join('\n')).filter(({ name }) => !(name in written));
    expect(found).toEqual([{ name: '--ui-table-surfce', line: 3 }]);
  });
});
