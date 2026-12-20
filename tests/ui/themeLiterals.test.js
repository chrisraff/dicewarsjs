/**
 * Theme-blind color literal guard (#220). Scan every JavaScript module in the
 * DOM UI, including the palette bridge. Color and shadow styling lives in the
 * stylesheets, where both themes can resolve the same control's tokens.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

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
