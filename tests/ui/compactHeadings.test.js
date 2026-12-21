// Compact layouts must keep headings in the accessibility tree.
import { readFileSync } from 'node:fs';
import { declarations, rules, selectorList, sheetNames } from '../helpers/cssSheets.js';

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

const srOnly = readFileSync('index.html', 'utf8').match(/\.sr-only\s*\{([^}]+)\}/)[1];
const SR_ONLY = declarations(srOnly);

function compactRule(sheet, selector, media) {
  const matches = rules(sheet).filter(
    rule => rule.media === media && selectorList(rule.selectors).includes(selector)
  );
  expect(matches.map(({ media: at }) => `${sheet}.css: ${selector} in ${at}`)).toHaveLength(1);
  return matches[0];
}

describe('compact layouts keep headings in the accessibility tree (#249)', () => {
  it.each(sheetNames())(
    '%s.css never removes a heading with display: none or visibility: hidden',
    sheet => {
      const offenders = rules(sheet).flatMap(({ selectors, body, media }) => {
        const hides = declarations(body).some(
          ({ property, value }) =>
            (property === 'display' && value === 'none') ||
            (property === 'visibility' && value === 'hidden')
        );
        if (!hides) return [];
        return selectorList(selectors)
          .filter(namesHeading)
          .map(name => `${name} (${media ?? 'top level'})`);
      });
      expect(offenders).toEqual([]);
    }
  );

  it.each([
    ['competition', '.bot-config h2', '@container hub (width < 800px) or (height < 500px)'],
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
    expect(declarations(rule.body)).toEqual([{ property: 'display', value: 'none' }]);
  });
});
