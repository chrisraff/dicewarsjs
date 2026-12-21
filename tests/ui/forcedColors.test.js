// Chromium keeps URL backgrounds but drops gradients and shadows in forced colors.
// Check the actual CSS cascade, including states styled through descendant selectors.
import { pick, rules, selectorList, sheetNames, splitTopLevel } from '../helpers/cssSheets.js';

const STATE =
  /\[aria-(?:pressed|selected|checked)=['"]?true['"]?\]|\[aria-current(?:=[^\]]*)?\]|:checked/;
const SYSTEM_COLOR =
  /\b(?:Canvas|CanvasText|ButtonFace|ButtonText|ButtonBorder|Highlight|HighlightText|GrayText|LinkText)\b/;

// Cut after the compound that owns the state. Skip negated states.
function stateKey(selector) {
  const compounds = splitTopLevel(selector.replace(/\s*([>+~])\s*/g, ' $1'), /\s/);
  const index = compounds.findIndex(part =>
    STATE.test(part.replace(/:not\([^()]*(?:\([^()]*\)[^()]*)*\)/g, ''))
  );
  if (index !== -1)
    return compounds
      .slice(0, index + 1)
      .join(' ')
      .replace(/ ([>+~])/g, ' $1 ');
}

const sheets = sheetNames().map(sheet => {
  const author = [];
  const forced = [];
  for (const rule of rules(sheet)) {
    const target = rule.atRules.some(a => /forced-colors:\s*active/.test(a)) ? forced : author;
    target.push({ ...rule, selectors: selectorList(rule.selectors) });
  }
  return [sheet, author, forced];
});

const highlight = rule =>
  /(?:^|;)\s*(?:background|border|outline)(?:-color)?\s*:[^;]*\bHighlight\b/.test(rule.body);
const [, , globalRules] = sheets.find(([sheet]) => sheet === 'tabletop');
const shared = globalRules
  .filter(highlight)
  .flatMap(rule => rule.selectors)
  .filter(selector => selector.startsWith('#app '))
  .map(selector => selector.slice('#app '.length));

it.each(sheets)(
  '%s uses system colors for selection, panels, controls and icons',
  (sheet, author, forced) => {
    for (const { body } of forced) {
      expect(body).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|var\(/i);
      // Without forced-color-adjust: none Chromium can put a Canvas backplate
      // under HighlightText, making the text invisible.
      if (/(?:^|;)\s*background(?:-color)?\s*:\s*Highlight\b/.test(body)) {
        expect(pick(body, 'forced-color-adjust')).toContain('none');
        expect(pick(body, 'color')).toContain('HighlightText');
        expect(pick(body, 'border-color')).toContain('Highlight');
        expect(pick(body, 'box-shadow')).toContain('none');
      }
    }
    const missing = [];
    for (const { selectors, body, line } of author) {
      const later = selector =>
        forced.filter(rule => rule.line > line && rule.selectors.includes(selector));
      const fills = pick(body, 'background');
      const panel = [...fills, ...pick(body, 'background-image')].some(v =>
        /url\(|var\(--panel\)/.test(v)
      );
      const button =
        pick(body, 'border').some(v => /^(?:0|none)$/.test(v)) &&
        fills.some(v => !/^(?:transparent|none)$/.test(v));
      for (const selector of selectors) {
        const where = `${sheet}.css:${line} ${selector}`;
        const override = prop => later(selector).flatMap(rule => pick(rule.body, prop));
        const state = stateKey(selector);
        if (state && !shared.some(key => state.endsWith(key)) && !later(state).some(highlight))
          missing.push(`${where} needs a Highlight state`);
        if (panel || ['.hub-shell', '.tt-dock'].includes(selector)) {
          if (!override('background').includes('Canvas'))
            missing.push(`${where} needs a Canvas background`);
        }
        if (button) {
          if (!override('border').some(v => /\bsolid\b/.test(v) && SYSTEM_COLOR.test(v)))
            missing.push(`${where} needs a visible border`);
        }
        if (
          pick(body, 'color').length &&
          /(?:\.tt-icon|(?:^|\s)svg)(?::[\w-]+(?:\([^)]*\))?)*$/.test(selector)
        ) {
          if (!override('color').some(v => v === 'inherit' || SYSTEM_COLOR.test(v)))
            missing.push(`${where} needs a system icon color`);
        }
      }
    }
    expect(missing).toEqual([]);
  }
);

it('keeps the rules art accent on system colours', () => {
  const [, , forced] = sheets.find(([sheet]) => sheet === 'dialogs');
  const fig = forced.find(rule => rule.selectors.includes('.dw-rules-fig'));
  expect(pick(fig.body, '--lilac')).toContain('Highlight');
  expect(pick(fig.body, '--ui-table-base')).toContain('HighlightText');
});
