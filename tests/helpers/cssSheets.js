/**
 * Read the UI stylesheets in tests.
 *
 * jsdom neither lays out nor cascades the external sheets, so the tests that
 * pin touch sizes, theme variables and contrast read `src/ui/*.css` as text.
 * This is the one parser they share: a brace walker that yields every style
 * rule with the at-rules around it, plus just enough colour arithmetic
 * (`var()`, `color-mix(in srgb, …)`, gradient stops) to turn a declaration
 * into channels that `tests/helpers/contrast.js` can measure (#250).
 *
 * Deliberately small. It understands the CSS this repo writes, and throws on
 * anything else rather than guessing, so a restyle the helper cannot follow
 * fails a test instead of measuring the wrong colour.
 *
 * @module tests/helpers/cssSheets
 */

import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseColor } from './contrast.js';

export const UI_DIR = resolve(process.cwd(), 'src/ui');

/** Every stylesheet directly under src/ui, by base name (`tabletop`, `home`, …). */
export function sheetNames() {
  return readdirSync(UI_DIR)
    .filter(name => name.endsWith('.css'))
    .map(name => name.slice(0, -'.css'.length))
    .sort();
}

/** A sheet's text with comments blanked out, line numbers preserved. */
export function readSheet(sheet) {
  return readFileSync(resolve(UI_DIR, `${sheet}.css`), 'utf8').replace(/\/\*[\s\S]*?\*\//g, c =>
    c.replace(/[^\n]/g, ' ')
  );
}

/**
 * Every style rule in source order. `media` is the innermost at-rule prelude
 * (null at the top level), so a pin can ask which declaration wins on equal
 * specificity; `atRules` lists every enclosing prelude, outermost first.
 * `line` is where the rule's block opens.
 *
 * @param {string} sheet - Base name under src/ui
 * @returns {{ selectors: string, body: string, media: string | null, atRules: string[], line: number }[]}
 */
export function rules(sheet) {
  const css = readSheet(sheet);
  const out = [];
  const preludes = [];
  let start = 0;
  for (let i = 0; i < css.length; i += 1) {
    if (css[i] === '{') {
      preludes.push({ text: css.slice(start, i).trim(), at: i });
      start = i + 1;
    } else if (css[i] === '}') {
      const { text: selectors, at } = preludes.pop();
      if (!selectors.startsWith('@')) {
        const atRules = preludes.map(p => p.text);
        out.push({
          selectors,
          body: css.slice(start, i),
          media: atRules.at(-1) ?? null,
          atRules,
          line: css.slice(0, at).split('\n').length,
        });
      }
      start = i + 1;
    }
  }
  return out;
}

/**
 * Split on a separator that sits outside every parenthesis, so the commas
 * inside `:is(a, b)` or `rgba(0, 0, 0, 0.5)` stay where they are.
 *
 * @param {string} text
 * @param {RegExp} separator - Matches one character (e.g. /,/ or /\s/)
 * @returns {string[]} Trimmed, non-empty parts
 */
export function splitTopLevel(text, separator) {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === '(') depth += 1;
    else if (text[i] === ')') depth -= 1;
    else if (depth === 0 && separator.test(text[i])) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts.map(part => part.trim()).filter(Boolean);
}

/** A rule's selector list, one normalised selector per entry. */
export function selectorList(selectors) {
  return splitTopLevel(selectors, /,/).map(s => s.replace(/\s+/g, ' '));
}

/** Every `property: value` in a rule body, in order. */
export function declarations(body) {
  return body
    .split(';')
    .map(text => /^\s*(--[\w-]+|[a-z-]+)\s*:\s*([\s\S]*?)\s*$/i.exec(text))
    .filter(Boolean)
    .map(([, property, value]) => ({ property: property.toLowerCase(), value }));
}

/** The values a rule body gives one property, in order. */
export function pick(body, property) {
  return declarations(body)
    .filter(d => d.property === property)
    .map(d => d.value);
}

/** Every value `selector` is given for `property` in a sheet, with its at-rule. */
export function declared(sheet, selector, property) {
  return rules(sheet)
    .filter(({ selectors }) => selectorList(selectors).includes(selector))
    .flatMap(({ body, media }) => pick(body, property).map(value => ({ value, media })));
}

/**
 * The one top-level value `selector` gives `property`. Throws unless there is
 * exactly one, so a pin never silently reads the wrong rule after a restyle.
 */
export function declaredOnce(sheet, selector, property) {
  const found = declared(sheet, selector, property).filter(({ media }) => media === null);
  if (found.length !== 1) {
    throw new Error(
      `cssSheets: expected one top-level ${property} for ${selector} in ${sheet}.css, found ${found.length}`
    );
  }
  return found[0].value;
}

/** The custom properties top-level rules for `selector` declare, last one winning. */
export function customProperties(sheet, selector) {
  const out = {};
  for (const { selectors, body, media } of rules(sheet)) {
    if (media !== null || !selectorList(selectors).includes(selector)) continue;
    for (const { property, value } of declarations(body)) {
      if (property.startsWith('--')) out[property] = value;
    }
  }
  return out;
}

/**
 * The index of the `)` that closes the `(` at `open`.
 *
 * @param {string} text
 * @param {number} open - Index of an opening parenthesis
 */
function closingParen(text, open) {
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    if (text[i] === '(') depth += 1;
    else if (text[i] === ')' && (depth -= 1) === 0) return i;
  }
  throw new Error(`cssSheets: unbalanced parentheses in "${text}"`);
}

/**
 * Every call to a CSS function in a value, outermost first, with its argument
 * text: `calls('a color-mix(in srgb, x, y)', 'color-mix')`.
 */
export function calls(value, name) {
  const out = [];
  const pattern = new RegExp(`(?<![\\w-])${name}\\(`, 'gi');
  for (const match of value.matchAll(pattern)) {
    const open = match.index + match[0].length - 1;
    const close = closingParen(value, open);
    out.push({ start: match.index, end: close + 1, args: value.slice(open + 1, close) });
  }
  return out;
}

/**
 * Replace every `var(--x[, fallback])` with its value from `vars`, repeatedly,
 * so a variable defined through another variable resolves all the way down.
 * An undefined variable with no fallback throws.
 *
 * @param {string} value
 * @param {Record<string, string>} vars
 */
export function substituteVars(value, vars) {
  let out = value;
  for (let guard = 0; guard < 32; guard += 1) {
    const [first] = calls(out, 'var');
    if (!first) return out;
    const [name, ...fallback] = splitTopLevel(first.args, /,/);
    const replacement = vars[name] ?? (fallback.length ? fallback.join(', ') : undefined);
    if (replacement === undefined) {
      throw new Error(`cssSheets: ${name} is not defined (in "${value}")`);
    }
    out = out.slice(0, first.start) + replacement + out.slice(first.end);
  }
  throw new Error(`cssSheets: var() substitution did not settle for "${value}"`);
}

/** `#rgba` and `#rrggbbaa`, which contrast.js does not read, as channels. */
function parseHexAlpha(text) {
  const m = /^#([0-9a-f]{4}|[0-9a-f]{8})$/i.exec(text);
  if (!m) return null;
  const hex = m[1].length === 4 ? [...m[1]].map(c => c + c).join('') : m[1];
  const byte = i => parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return { r: byte(0), g: byte(1), b: byte(2), a: byte(3) / 255 };
}

const KEYWORDS = {
  transparent: { r: 0, g: 0, b: 0, a: 0 },
  white: { r: 255, g: 255, b: 255, a: 1 },
  black: { r: 0, g: 0, b: 0, a: 1 },
};

/**
 * `color-mix(in srgb, A [p%], B [q%])`, per CSS Color 5: missing percentages
 * fill to 100%, the mix runs on premultiplied alpha, and a pair summing below
 * 100% scales the result's alpha down.
 */
function colorMix(args, vars) {
  const [space, ...colors] = splitTopLevel(args, /,/);
  if (space !== 'in srgb' || colors.length !== 2) {
    throw new Error(`cssSheets: only two-colour color-mix(in srgb, …) is supported, not "${args}"`);
  }
  const parts = colors.map(text => {
    const tokens = splitTopLevel(text, /\s/);
    const pct = tokens.length > 1 && /%$/.test(tokens.at(-1)) ? parseFloat(tokens.pop()) : null;
    return { color: resolveColor(tokens.join(' '), vars), pct };
  });
  let [p1, p2] = parts.map(p => p.pct);
  if (p1 === null && p2 === null) [p1, p2] = [50, 50];
  else if (p1 === null) p1 = 100 - p2;
  else if (p2 === null) p2 = 100 - p1;
  const sum = p1 + p2;
  if (sum <= 0) throw new Error(`cssSheets: color-mix percentages sum to ${sum} in "${args}"`);
  const [w1, w2] = [p1 / sum, p2 / sum];
  const [c1, c2] = parts.map(p => p.color);
  const a = c1.a * w1 + c2.a * w2;
  const channel = k => (a === 0 ? 0 : (c1[k] * c1.a * w1 + c2[k] * c2.a * w2) / a);
  return { r: channel('r'), g: channel('g'), b: channel('b'), a: a * Math.min(1, sum / 100) };
}

/**
 * Resolve one CSS colour to `{ r, g, b, a }`: hex (3, 4, 6 or 8 digits),
 * `rgb()`/`rgba()`, `transparent`/`white`/`black`, `var()` against `vars`, and
 * `color-mix(in srgb, …)`. Anything else throws.
 *
 * @param {string} value
 * @param {Record<string, string>} [vars]
 */
export function resolveColor(value, vars = {}) {
  const text = substituteVars(value.trim(), vars);
  const lower = text.toLowerCase();
  if (KEYWORDS[lower]) return { ...KEYWORDS[lower] };
  const [mix] = calls(text, 'color-mix');
  if (mix && mix.start === 0 && mix.end === text.length) return colorMix(mix.args, vars);
  return parseHexAlpha(text) ?? parseColor(text);
}

/**
 * The colour stops of a `linear-gradient()` (or of a plain colour, as one
 * stop), resolved. A leading direction or angle and every stop position are
 * dropped: the stops are what text on the gradient can land on.
 *
 * @param {string} value
 * @param {Record<string, string>} [vars]
 */
export function gradientStops(value, vars = {}) {
  const text = substituteVars(value.trim(), vars);
  const [gradient] = calls(text, 'linear-gradient');
  if (!gradient) return [resolveColor(text, vars)];
  if (gradient.start !== 0 || gradient.end !== text.length) {
    throw new Error(`cssSheets: expected a lone linear-gradient(), got "${value}"`);
  }
  const args = splitTopLevel(gradient.args, /,/);
  if (/^(to\s|-?[\d.]+(deg|turn|rad|grad)$)/.test(args[0])) args.shift();
  return args.map(stop => {
    const tokens = splitTopLevel(stop, /\s/);
    while (tokens.length > 1 && /^-?[\d.]+(%|px|em)$/.test(tokens.at(-1))) tokens.pop();
    return resolveColor(tokens.join(' '), vars);
  });
}
