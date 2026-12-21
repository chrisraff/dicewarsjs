import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { VAR_MAP } from '../../src/ui/applyThemeVars.js';
import {
  calls,
  declarations,
  resolveColor,
  rules,
  selectorList,
  sheetNames,
  readSheet,
  UI_DIR,
} from '../helpers/cssSheets.js';
import { FIXED_COLOR_PAIRS } from '../helpers/fixedColorPairs.js';

// Plain white or black pixels disappear in one of the themes. Match whole colors
// and shadow/border keywords, ignoring white-space and longer hex literals.
const BANNED =
  /#(?:ffffff|fff)(?:[0-9a-f]{2}|[0-9a-f])?(?![0-9a-f])|#(?:000000|000)(?:[0-9a-f]{2}|[0-9a-f])?(?![0-9a-f])|rgba?\(\s*0\s*,\s*0\s*,\s*0\s*[,)]|rgba?\(\s*255\s*,\s*255\s*,\s*255\s*[,)]|(?::\s*|['"`]|\d(?:px|em|rem|%)\s+|\bsolid\s+)(?:white|black)(?![\w-])/gi;

const modules = readdirSync(UI_DIR, { recursive: true })
  .filter(file => /\.jsx?$/.test(file))
  .map(file => {
    const blank = text => text.replace(/[^\n]/g, ' ');
    const code = readFileSync(join(UI_DIR, file), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, blank)
      .replace(/(?<![:\\])\/\/[^\n]*/g, '');
    return [file, code];
  });

function findReferences(sources, pattern) {
  return sources.flatMap(([file, text]) =>
    [...text.matchAll(pattern)].map(({ 0: token, index }) => ({
      token,
      source: `${file}:${text.slice(0, index).split('\n').length}`,
    }))
  );
}

it('keeps theme-blind black and white out of UI modules', () => {
  expect(findReferences(modules, BANNED)).toEqual([]);
});

it('provides every theme variable referenced by CSS or JS', () => {
  const sheets = sheetNames().map(sheet => [`${sheet}.css`, readSheet(sheet)]);
  const references = findReferences([...modules, ...sheets], /var\(\s*--ui-[\w-]+/g);
  const unknown = references.filter(({ token }) => !(token.slice(4).trim() in VAR_MAP));
  expect(unknown).toEqual([]);
});

// Opaque surfaces and all text require a theme token or a measured fixed pair.
// Highlights and shadows may tint the surface underneath.
const INK =
  /^(?:color|fill|stroke|caret-color|accent-color|-webkit-text-fill-color|text-decoration-color)$/;
const SURFACE =
  /^(?:background(?:-color|-image)?|border(?:-(?:top|right|bottom|left|block|inline)(?:-(?:start|end))?)?(?:-color)?|outline(?:-color)?)$/;

/*
 * Rules allowed literal ink with no contrast pin. Keep this short; prefer a
 * theme variable or a measured fixed pair.
 */
const BRAND_ART = [
  // The in-game DICE WARS logo (aria-hidden; the button names it). Cream and
  // gold letters inside their own dark text stroke, so they read on any theme.
  { sheet: 'tabletop', selector: '.tt-logo' },
  { sheet: 'tabletop', selector: '.tt-logo span + span' },
  // The same wordmark on the illustrated title screen, also stroked and aria-hidden.
  { sheet: 'home', selector: '.home-wordmark span' },
  { sheet: 'home', selector: '.home-wordmark span + span' },
  // Decorative sparkles over the title art: an aria-hidden SVG, no text.
  { sheet: 'home', selector: '.home-sparkles' },
];

const ALLOWED = [
  ...FIXED_COLOR_PAIRS.flatMap(({ sheet, ink, paint }) => [
    { sheet, selector: ink },
    { sheet, selector: paint },
  ]),
  ...BRAND_ART,
];

/*
 * Named colours worth catching. CSS system colours (Canvas, CanvasText,
 * Highlight, HighlightText, ButtonText, GrayText, …) are deliberately absent:
 * forced-colors rules depend on them.
 */
const NAMED =
  /(?<![\w-])(?:white|black|red|green|blue|yellow|orange|purple|pink|gr[ae]y|silver|gold|navy|maroon|teal|olive|lime|aqua|cyan|magenta|fuchsia|brown)(?![\w-])/gi;
const HEX = /#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![0-9a-f])/gi;
const FUNCTIONAL = /(?<![\w-])(?:rgba?|hsla?)\([^()]*\)/gi;

/** Whether a functional colour's alpha is 1: `rgb(…)`, `rgba(…, a)`, `hsl(… / a)`. */
function functionalIsOpaque(text) {
  const args = text.slice(text.indexOf('(') + 1, -1);
  const alpha = args.includes('/') ? args.split('/')[1] : args.split(',')[3];
  if (alpha === undefined) return true;
  const value = alpha.trim().endsWith('%') ? parseFloat(alpha) / 100 : parseFloat(alpha);
  return value >= 1;
}

/**
 * Every colour literal in a declaration value, with whether it is opaque.
 * `url()` contents are ignored, a `color-mix()` that mixes in a `var()` is a
 * theme tint and dropped, and a literal-only `color-mix()` is resolved and
 * judged by its result.
 */
function colorLiterals(value) {
  let text = value;
  const found = [];
  const blankCalls = (name, keep) => {
    for (const call of calls(text, name).reverse()) {
      const whole = text.slice(call.start, call.end);
      if (keep) keep(whole);
      text = text.slice(0, call.start) + ' '.repeat(whole.length) + text.slice(call.end);
    }
  };
  blankCalls('url');
  blankCalls('color-mix', whole => {
    if (whole.includes('var(')) return;
    found.push({ literal: whole, opaque: resolveColor(whole).a >= 1 });
  });
  for (const [hex] of text.matchAll(HEX)) {
    found.push({ literal: hex, opaque: resolveColor(hex).a >= 1 });
  }
  for (const [fn] of text.matchAll(FUNCTIONAL)) {
    found.push({ literal: fn, opaque: functionalIsOpaque(fn) });
  }
  for (const [name] of text.matchAll(NAMED)) found.push({ literal: name, opaque: true });
  return found;
}

/** The declarations in one rule body that break the ink and surface rules above. */
function themeBlindDeclarations(body) {
  return declarations(body).flatMap(({ property, value }) => {
    const ink = INK.test(property);
    if (!ink && !SURFACE.test(property)) return [];
    return colorLiterals(value)
      .filter(({ opaque }) => ink || opaque)
      .map(({ literal }) => `${property}: ${literal}`);
  });
}

const isAllowed = (sheet, selectors) =>
  selectorList(selectors).some(selector =>
    ALLOWED.some(entry => entry.sheet === sheet && entry.selector === selector)
  );

const inForcedColors = atRules => atRules.some(prelude => /forced-colors/.test(prelude));

describe('theme-blind color literals in the stylesheets (#250)', () => {
  const sheets = sheetNames();

  it.each(sheets)('%s.css uses theme tokens for ink and opaque surfaces', sheet => {
    const hits = rules(sheet)
      .filter(({ selectors, atRules }) => !inForcedColors(atRules) && !isAllowed(sheet, selectors))
      .flatMap(({ selectors, body, line }) =>
        themeBlindDeclarations(body).map(
          hit => `${selectors.replace(/\s+/g, ' ')} { ${hit} } (line ${line})`
        )
      );
    expect(hits).toEqual([]);
  });

  /*
   * An allow-list entry for a rule that no longer exists, or no longer needs
   * it, would let a later rule of the same name through unexamined.
   */
  it.each(ALLOWED.map(entry => [`${entry.sheet} ${entry.selector}`, entry]))(
    'allow-list entry %s still names a rule with a fixed colour',
    (_, { sheet, selector }) => {
      const matching = rules(sheet).filter(({ selectors }) =>
        selectorList(selectors).includes(selector)
      );
      expect(matching.length).toBeGreaterThan(0);
      expect(matching.flatMap(({ body }) => themeBlindDeclarations(body)).length).toBeGreaterThan(
        0
      );
    }
  );
});

it('detects fixed ink and opaque surfaces while allowing tints and decorative shadows', () => {
  expect(
    themeBlindDeclarations(`
    color: #ffffffcc;
    background: linear-gradient(white, var(--ui-body-bg));
    border: 1px solid rgb(0,0,0);
    outline-color: #ffffff19;
    background-color: color-mix(in srgb, var(--ui-table-base) 90%, #11031d);
    box-shadow: inset 0 2px #fff;
  `)
  ).toEqual(['color: #ffffffcc', 'background: white', 'border: rgb(0,0,0)']);
});
