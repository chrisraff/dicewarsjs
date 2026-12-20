/**
 * Theme-blind color literal guard (#220). Scan every JavaScript module in the
 * DOM UI, including the palette bridge. Color and shadow styling lives in the
 * stylesheets, where both themes can resolve the same control's tokens.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import {
  calls,
  declarations,
  resolveColor,
  rules,
  selectorList,
  sheetNames,
} from '../helpers/cssSheets.js';
import { FIXED_COLOR_PAIRS } from '../helpers/fixedColorPairs.js';

const UI_DIR = resolve(process.cwd(), 'src/ui');

/*
 * Pure black and white only, in every spelling that reaches CSS: 3- and 6-digit
 * hex with an optional alpha nibble or pair (`#fff8`, `#00000080` — the modern
 * spelling of exactly the `rgba(0,0,0,0.6)` literals this guard was written
 * for), `rgb()` alongside `rgba()` (opaque black is no more theme-aware than
 * translucent black), and the `white` / `black` keywords.
 *
 * A longer hex that merely starts with the same digits (`#fff3b0`, `#000a1f`)
 * is excluded by the trailing lookahead, and longest-first alternation makes
 * `#ffffff` one hit rather than `#fff` plus a tail. The keywords are matched
 * only where CSS takes a value — after a colon or a quote, or after a length or
 * `solid` inside a shadow or border — so the words in JSX text or an aria-label
 * are left alone, and `(?![\w-])` keeps the `white-space` property (not a
 * color) out of it.
 */
const BANNED =
  /#(?:ffffff|fff)(?:[0-9a-f]{2}|[0-9a-f])?(?![0-9a-f])|#(?:000000|000)(?:[0-9a-f]{2}|[0-9a-f])?(?![0-9a-f])|rgba?\(\s*0\s*,\s*0\s*,\s*0\s*[,)]|rgba?\(\s*255\s*,\s*255\s*,\s*255\s*[,)]|(?::\s*|['"`]|\d(?:px|em|rem|%)\s+|\bsolid\s+)(?:white|black)(?![\w-])/gi;

/** Every .js and .jsx under src/ui, recursively, as absolute paths. */
function uiFiles(dir = UI_DIR) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return uiFiles(path);
    return /\.jsx?$/.test(entry.name) ? [path] : [];
  });
}

/*
 * Blank out comments while preserving line numbers, so a failure can point at
 * the line. A prose comment explaining why a literal was retired must not
 * itself count as the literal. Line comments are only recognised when the `//`
 * isn't preceded by a colon, so a `https://` inside a string survives intact.
 */
function stripComments(source) {
  const blank = text => text.replace(/[^\n]/g, ' ');
  return source
    .replace(/\/\*[\s\S]*?\*\//g, blank)
    .replace(/(^|[^:\\])\/\/[^\n]*/gm, (match, lead) => lead + blank(match.slice(lead.length)));
}

/** Every banned literal in a file, as `literal (line N)` strings. */
function findLiterals(path) {
  const source = stripComments(readFileSync(path, 'utf8'));
  const hits = [];
  for (const match of source.matchAll(BANNED)) {
    const line = source.slice(0, match.index).split('\n').length;
    hits.push(`${match[0]} (line ${line})`);
  }
  return hits;
}

describe('theme-blind color literals (#220)', () => {
  const files = uiFiles().sort();

  it('finds the src/ui tree to scan', () => {
    expect(files.length).toBeGreaterThan(10);
  });

  it.each(files.map(path => [relative(UI_DIR, path), path]))(
    '%s uses theme tokens for dark and light surfaces',
    (_, path) => {
      expect(findLiterals(path)).toEqual([]);
    }
  );
});

/*
 * The guard's own guard. Everything above is only as good as the pattern it
 * scans with, and a regex edit that quietly stops matching would leave every
 * file passing — the failure mode a tripwire cannot afford. BANNED is global
 * and therefore stateful, so each case gets its own copy.
 */
describe('the theme-blind literal pattern', () => {
  const matches = text => new RegExp(BANNED.source, BANNED.flags).test(text);

  it.each([
    "color: '#fff'",
    "color: '#FFFFFF'",
    "background: '#ffffff80'",
    "borderColor: '#fff8'",
    "boxShadow: '0 2px 4px #00000080'",
    "textShadow: '1px 1px 4px rgba(0,0,0,.6)'",
    "color: 'rgb(255,255,255)'",
    "borderColor: 'rgba( 255 , 255 , 255 , 0.3 )'",
    'color: white;',
    "color: 'black'",
    "border: '1px solid white'",
    "textShadow: '0 0 4px black'",
  ])('flags %s', text => {
    expect(matches(text)).toBe(true);
  });

  it.each([
    "color: '#fff3b0'",
    "color: '#fff5e0'",
    "color: '#000a1f'",
    "color: '#935a00'",
    "background: 'var(--ui-overlay-bg)'",
    '  white-space: nowrap;',
    "whiteSpace: 'nowrap'",
    'wrote it on a blackboard',
    'trailing whitespace',
  ])('ignores %s', text => {
    expect(matches(text)).toBe(false);
  });

  it('blanks comments without moving the code around them', () => {
    const source = [
      '/* was #fff */',
      "const a = '#fff'; // now #fff",
      "const b = 'https://x';",
    ].join('\n');
    const stripped = stripComments(source);
    expect(stripped.split('\n').map(line => line.length)).toEqual(
      source.split('\n').map(line => line.length)
    );
    expect(stripped.split('\n')[0].trim()).toBe('');
    expect(stripped).toContain("const a = '#fff';");
    expect(stripped).toContain("const b = 'https://x';");
    expect(stripped.split('\n')[1]).not.toContain('now');
  });
});

/*
 * The stylesheets (#250). Since #244 nearly all UI colour lives in
 * src/ui/*.css, so the JS scan above no longer sees the place where a
 * theme-blind `color: #fff` would land. A blanket black-and-white ban does not
 * fit CSS: the sheets use translucent white and black on purpose, as
 * highlights and shadows that tint whatever theme sits under them. So this
 * scan asks a narrower question, of the declarations that decide legibility:
 *
 * - Ink (`color`, `fill`, `stroke`, …) may not be a colour literal at all,
 *   opaque or translucent: `#ffffffcc` text vanishes on the light theme just
 *   like `#fff`.
 * - Surfaces and edges (`background*`, `border*`, `outline*`) may not be an
 *   opaque literal. Translucent ones are overlays and pass.
 * - `color-mix()` with a `var()` in it is a tint of the theme, not a literal.
 *   Shadows, text strokes and filters are decoration and are not scanned.
 * - Rules inside `@media (forced-colors: active)` are skipped: there the
 *   browser's palette rules, and system colours (`CanvasText`, `Highlight`,
 *   …) are keywords this scan never treats as literals anyway.
 *
 * A rule may break this only if it is a fixed pair the contrast tests measure
 * (tests/helpers/fixedColorPairs.js) or on the brand-art list below.
 */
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

  it('finds the stylesheets to scan', () => {
    expect(sheets.length).toBeGreaterThan(5);
  });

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

describe('the stylesheet literal scan', () => {
  it.each([
    'color: #fff',
    'color: #ffffffcc',
    'color: rgba(255, 255, 255, 0.8)',
    'color: white',
    'fill: #34233e',
    'background: #ffffff',
    'background-color: rgb(18, 18, 42)',
    'background: linear-gradient(#ffdf62, #ffc338)',
    'border: 1px solid #000',
    'border-inline-start-color: black',
    'outline: 2px solid hsl(0 0% 100%)',
    'background: color-mix(in srgb, #ffffff 50%, #000000)',
  ])('flags %s', declaration => {
    expect(themeBlindDeclarations(declaration)).not.toEqual([]);
  });

  it.each([
    'color: var(--ui-text)',
    'color: color-mix(in srgb, var(--seat) 45%, var(--ui-text))',
    'background: #ffffff19',
    'background: rgba(0, 0, 0, 0.5)',
    'background: hsl(0 0% 100% / 10%)',
    'background: color-mix(in srgb, var(--ui-table-base) 90%, #11031d)',
    'background: color-mix(in srgb, #ffffff 20%, transparent)',
    "background: url('./sea.svg#fff') no-repeat",
    'box-shadow: inset 0 2px #ffffff, 0 3px #000',
    '-webkit-text-stroke: 0.1em #28183d',
    'color: CanvasText',
    'background: Highlight',
    'border-color: ButtonText',
    'color: currentColor',
    'background: transparent',
    'white-space: nowrap',
  ])('ignores %s', declaration => {
    expect(themeBlindDeclarations(declaration)).toEqual([]);
  });

  it('skips only the rules inside a forced-colors block', () => {
    expect(inForcedColors(['@media (forced-colors: active)'])).toBe(true);
    expect(inForcedColors(['@media (hover: hover)', '@media (forced-colors: active)'])).toBe(true);
    expect(inForcedColors(['@media (hover: hover)'])).toBe(false);
    expect(inForcedColors([])).toBe(false);
  });
});
