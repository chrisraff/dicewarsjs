// jsdom skips the external UI stylesheets. Read the selectors, media queries
// and colors used by the layout and accessibility tests directly from CSS.

import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseColor } from './contrast.js';

export const UI_DIR = resolve(process.cwd(), 'src/ui');

export function sheetNames() {
  return readdirSync(UI_DIR)
    .filter(name => name.endsWith('.css'))
    .map(name => name.slice(0, -'.css'.length))
    .sort();
}

export function readSheet(sheet) {
  return readFileSync(resolve(UI_DIR, `${sheet}.css`), 'utf8').replace(/\/\*[\s\S]*?\*\//g, c =>
    c.replace(/[^\n]/g, ' ')
  );
}

// Source order and enclosing at-rules decide whether a layout override wins.
const cache = new Map();
export function rules(sheet) {
  if (cache.has(sheet)) return cache.get(sheet);
  const css = readSheet(sheet);
  const out = [];
  const preludes = [];
  let start = 0;
  let line = 1;
  for (let i = 0; i < css.length; i += 1) {
    if (css[i] === '\n') line++;
    if (css[i] === '{') {
      preludes.push({ text: css.slice(start, i).trim(), line });
      start = i + 1;
    } else if (css[i] === '}') {
      const { text: selectors, line: openingLine } = preludes.pop();
      if (!selectors.startsWith('@')) {
        const atRules = preludes.map(p => p.text);
        out.push({
          selectors,
          body: css.slice(start, i),
          media: atRules.at(-1) ?? null,
          atRules,
          line: openingLine,
        });
      }
      start = i + 1;
    }
  }
  cache.set(sheet, out);
  return out;
}

// Keep commas and whitespace inside :is(), color-mix(), etc. intact.
export function splitTopLevel(text, separator) {
  const parts = [];
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === '(') i = closingParen(text, i);
    else if (separator.test(text[i])) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts.map(part => part.trim()).filter(Boolean);
}

export function selectorList(selectors) {
  return splitTopLevel(selectors, /,/).map(s => s.replace(/\s+/g, ' '));
}

export function declarations(body) {
  return body
    .split(';')
    .map(text => /^\s*(--[\w-]+|[a-z-]+)\s*:\s*([\s\S]*?)\s*$/i.exec(text))
    .filter(Boolean)
    .map(([, property, value]) => ({ property: property.toLowerCase(), value }));
}

export function pick(body, property) {
  return declarations(body)
    .filter(d => d.property === property)
    .map(d => d.value);
}

export function declared(sheet, selector, property) {
  return rules(sheet)
    .filter(({ selectors }) => selectorList(selectors).includes(selector))
    .flatMap(({ body, media }) => pick(body, property).map(value => ({ value, media })));
}

export function declaredOnce(sheet, selector, property) {
  const found = declared(sheet, selector, property).filter(({ media }) => media === null);
  if (found.length !== 1) {
    throw new Error(
      `cssSheets: expected one top-level ${property} for ${selector} in ${sheet}.css, found ${found.length}`
    );
  }
  return found[0].value;
}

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

function closingParen(text, open) {
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    if (text[i] === '(') depth += 1;
    else if (text[i] === ')' && (depth -= 1) === 0) return i;
  }
  throw new Error(`cssSheets: unbalanced parentheses in "${text}"`);
}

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

function substituteVars(value, vars) {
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

const KEYWORDS = { transparent: '#0000', white: '#fff', black: '#000' };

// Mix premultiplied sRGB channels, including the alpha penalty for a total below 100%.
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

export function resolveColor(value, vars = {}) {
  const text = substituteVars(value.trim(), vars);
  const [mix] = calls(text, 'color-mix');
  if (mix && mix.start === 0 && mix.end === text.length) return colorMix(mix.args, vars);
  return parseColor(KEYWORDS[text.toLowerCase()] ?? text);
}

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
