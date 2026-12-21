/**
 * Compact layouts may hide a heading visually, but never with `display: none`, which also drops it
 * from the accessibility tree and from screen-reader heading navigation (#249). They reuse the
 * `.sr-only` declarations from index.html instead.
 */
import { readFileSync, readdirSync } from 'node:fs';

const SHEETS = readdirSync('src/ui')
  .filter(name => name.endsWith('.css'))
  .map(name => name.slice(0, -'.css'.length));

/** Every style rule in source order, with the at-rule it sits in (null at the top level). */
function rules(css) {
  const source = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const out = [];
  const preludes = [];
  let start = 0;
  for (let i = 0; i < source.length; i += 1) {
    if (source[i] === '{') {
      preludes.push(source.slice(start, i).trim());
      start = i + 1;
    } else if (source[i] === '}') {
      const selectors = preludes.pop();
      const media = preludes.at(-1) ?? null;
      if (!selectors.startsWith('@')) out.push({ selectors, body: source.slice(start, i), media });
      start = i + 1;
    }
  }
  return out;
}

function sheetRules(sheet) {
  return rules(readFileSync(`src/ui/${sheet}.css`, 'utf8'));
}

/** `property: value` pairs of a rule body, whitespace-normalized. */
function declarations(body) {
  return body
    .split(';')
    .map(declaration => declaration.trim().replace(/\s+/g, ' '))
    .filter(Boolean);
}

/** The last compound selector, with the contents of functional pseudo-classes dropped. */
function subject(selector) {
  let flat = selector.trim();
  while (/\([^()]*\)/.test(flat)) flat = flat.replace(/\([^()]*\)/g, '[]');
  return flat.split(/\s*[\s>+~]\s*/).at(-1);
}

/**
 * Selectors that name a heading, or the hub intro block that holds the hub's h1. A pseudo-element
 * such as `h1::after` is decoration, not the heading, so it may be hidden.
 */
function namesHeading(selector) {
  const last = subject(selector);
  if (last.includes('::')) return false;
  return /^h[1-6](?![\w-])/.test(last) || last.startsWith('.hub-intro');
}

const SR_ONLY = (() => {
  const html = readFileSync('index.html', 'utf8');
  const style = html.match(/<style>([\s\S]*?)<\/style>/)[1];
  const rule = rules(style).find(({ selectors }) => selectors === '.sr-only');
  return declarations(rule.body);
})();

function compactRule(sheet, selector, media) {
  const matches = sheetRules(sheet).filter(
    rule => rule.media === media && rule.selectors.split(',').some(name => name.trim() === selector)
  );
  expect(matches.map(({ media: at }) => `${sheet}.css: ${selector} in ${at}`)).toHaveLength(1);
  return matches[0];
}

describe('compact layouts keep headings in the accessibility tree (#249)', () => {
  it('reads the visually-hidden pattern from index.html', () => {
    expect(SR_ONLY).toEqual(
      expect.arrayContaining(['position: absolute', 'clip: rect(0, 0, 0, 0)', 'overflow: hidden'])
    );
  });

  it.each(SHEETS)(
    '%s.css never removes a heading with display: none or visibility: hidden',
    sheet => {
      const offenders = sheetRules(sheet).flatMap(({ selectors, body, media }) => {
        const hides = declarations(body).some(
          declaration => declaration === 'display: none' || declaration === 'visibility: hidden'
        );
        if (!hides) return [];
        return selectors
          .split(',')
          .map(name => name.trim())
          .filter(namesHeading)
          .map(name => `${name} (${media ?? 'top level'})`);
      });
      expect(offenders).toEqual([]);
    }
  );

  it('flags the selectors the check is meant to catch', () => {
    expect(namesHeading('.bot-config h2')).toBe(true);
    expect(namesHeading('.home-options > h1')).toBe(true);
    expect(namesHeading('.hub-intro:has(+ .bot-setup)')).toBe(true);
    expect(namesHeading('.hub-intro:has(+ .bot-setup) p')).toBe(false);
    expect(namesHeading('.preview-header h1::after')).toBe(false);
    expect(namesHeading('.bot-lineup')).toBe(false);
  });

  it.each([
    ['competition', '.bot-config h2', '@container hub (width < 800px)'],
    ['competition', '.bot-config h2', '@container hub (width >= 560px) and (height < 500px)'],
    [
      'competition',
      '.hub-intro:has(+ .bot-setup)',
      '@container hub (width >= 560px) and (height < 500px)',
    ],
    ['home', '.home-options h2', '@container home (width >= 560px) and (height < 317px)'],
  ])('%s.css hides %s visually in %s', (sheet, selector, media) => {
    expect(declarations(compactRule(sheet, selector, media).body)).toEqual(SR_ONLY);
  });

  it('drops only the decorative hub subtitle from the landscape intro', () => {
    const rule = compactRule(
      'competition',
      '.hub-intro:has(+ .bot-setup) p',
      '@container hub (width >= 560px) and (height < 500px)'
    );
    expect(declarations(rule.body)).toEqual(['display: none']);
  });
});
