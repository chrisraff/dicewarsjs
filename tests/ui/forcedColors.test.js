/**
 * Under `forced-colors: active` (Windows High Contrast) the browser replaces
 * author colours with system colours and drops box-shadows, so a selected or
 * current state drawn only with fills, shadows and colour vanishes (#247).
 *
 * Every state rule in src/ui/*.css therefore needs a counterpart inside a
 * `@media (forced-colors: active)` block of the same sheet that:
 * - repeats the state selector exactly (cut after the compound carrying the
 *   state, so `.dw-tab[aria-current] .tt-icon` needs `.dw-tab[aria-current]`),
 *   which gives it the same specificity;
 * - comes later in the sheet, so it wins the cascade;
 * - paints with the `Highlight` system colour, which forced colours keep.
 * A new `[aria-pressed='true']` (or current, selected, checked) rule without
 * one fails here.
 */
import { readdirSync, readFileSync } from 'node:fs';

const SHEETS = readdirSync('src/ui')
  .filter(name => name.endsWith('.css'))
  .sort();

/** Every style rule in source order, with the at-rule preludes around it. */
function rules(sheet) {
  const css = readFileSync(`src/ui/${sheet}`, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const out = [];
  const preludes = [];
  let start = 0;
  for (let i = 0; i < css.length; i += 1) {
    if (css[i] === '{') {
      preludes.push(css.slice(start, i).trim());
      start = i + 1;
    } else if (css[i] === '}') {
      const selectors = preludes.pop();
      if (!selectors.startsWith('@')) {
        out.push({ selectors, body: css.slice(start, i), media: [...preludes] });
      }
      start = i + 1;
    }
  }
  return out;
}

/** Split on commas that are not inside parentheses. */
function splitTop(text, separator) {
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

const normalize = selector => selector.replace(/\s+/g, ' ').trim();

/**
 * A state that marks the selected or current item. `:not([aria-current])` and
 * `[aria-pressed='false']` mark the opposite, so they do not count.
 */
const STATE =
  /\[aria-(?:pressed|selected|checked)=['"]?true['"]?\]|\[aria-current(?:=[^\]]*)?\]|:checked/;

function stripNegations(compound) {
  let out = compound;
  let previous;
  do {
    previous = out;
    out = out.replace(/:not\([^()]*(?:\([^()]*\)[^()]*)*\)/g, '');
  } while (out !== previous);
  return out;
}

/** The selector up to and including the compound that carries the state. */
function stateKey(selector) {
  const compounds = splitTop(normalize(selector).replace(/\s*([>+~])\s*/g, ' $1'), /\s/);
  const index = compounds.findIndex(compound => STATE.test(stripNegations(compound)));
  if (index === -1) return null;
  return normalize(
    compounds
      .slice(0, index + 1)
      .join(' ')
      .replace(/ ([>+~])/g, ' $1 ')
  );
}

const isForced = media => media.some(prelude => /forced-colors:\s*active/.test(prelude));

function stateRules(sheet) {
  return rules(sheet).flatMap((rule, index) =>
    isForced(rule.media)
      ? []
      : splitTop(rule.selectors, /,/)
          .map(stateKey)
          .filter(Boolean)
          .map(key => ({ key, index }))
  );
}

function forcedRules(sheet) {
  return rules(sheet)
    .map((rule, index) => ({ ...rule, index }))
    .filter(rule => isForced(rule.media))
    .map(rule => ({
      index: rule.index,
      selectors: splitTop(rule.selectors, /,/).map(normalize),
      body: rule.body,
    }));
}

const paintsHighlight = body =>
  body
    .split(';')
    .map(declaration => declaration.trim())
    .some(declaration =>
      /^(?:background(?:-color)?|border(?:-color)?|outline(?:-color)?)\s*:.*\bHighlight\b/.test(
        declaration
      )
    );

const ALL_STATES = SHEETS.flatMap(sheet =>
  [...new Set(stateRules(sheet).map(({ key }) => key))].map(key => [sheet, key])
);

describe('Selected and current states under forced colours (#247)', () => {
  it.each([
    ['home.css', ".home-choices button[aria-pressed='true']"],
    ['dialogs.css', ".dw-set-opt[aria-pressed='true']"],
    ['competition.css', ".bot-choices button[aria-pressed='true']"],
    ['competition.css', ".bot-entry[aria-pressed='true']"],
    ['replay.css', ".replay-speed [aria-pressed='true']"],
    ['hubs.css', '.dw-tab[aria-current]'],
    ['tabletop.css', ".dw-table .tt-group[aria-pressed='true']"],
    ['tabletop.css', '.tt-player[aria-current]'],
  ])('%s finds the state %s', (sheet, key) => {
    expect(ALL_STATES).toContainEqual([sheet, key]);
  });

  it.each(ALL_STATES)('%s %s has a later forced-colors rule painting Highlight', (sheet, key) => {
    const lastState = Math.max(
      ...stateRules(sheet)
        .filter(rule => rule.key === key)
        .map(rule => rule.index)
    );
    const counterparts = forcedRules(sheet).filter(rule => rule.selectors.includes(key));
    expect(counterparts.map(rule => rule.selectors)).not.toHaveLength(0);
    // A Highlight background, border or outline, after the last state rule.
    expect(counterparts.some(rule => rule.index > lastState && paintsHighlight(rule.body))).toBe(
      true
    );
  });

  it('cuts descendant selectors at the state and ignores negated states', () => {
    expect(stateKey('.dw-tab[aria-current] .tt-icon')).toBe('.dw-tab[aria-current]');
    expect(stateKey(".a > .b[aria-pressed='true'] .c")).toBe(".a > .b[aria-pressed='true']");
    expect(stateKey('.dw-tab:hover:not([aria-current])')).toBeNull();
    expect(stateKey(".x button[aria-pressed='false']:hover")).toBeNull();
    expect(stateKey('.dw-table:is([data-light], [data-wong]) .tt-player[aria-current]')).toBe(
      '.dw-table:is([data-light], [data-wong]) .tt-player[aria-current]'
    );
  });

  it('opts a Highlight fill out of forced colours and sets its text and shadow', () => {
    // Left to adjust, Chromium paints a Canvas backplate behind the label, and HighlightText on
    // Canvas is unreadable (white on white in its light palette). Opting out brings the author's
    // border and shadow colours back, so the rule replaces those too.
    const fills = SHEETS.flatMap(sheet =>
      forcedRules(sheet)
        .filter(({ body }) => /(?:^|;)\s*background(?:-color)?\s*:\s*Highlight\b/.test(body))
        .map(({ selectors, body }) => ({ sheet, selectors, body }))
    );
    expect(fills.length).toBeGreaterThanOrEqual(6);
    const required = [
      ['forced-color-adjust: none', /forced-color-adjust:\s*none/],
      ['color: HighlightText', /(?:^|;)\s*color:\s*HighlightText/],
      ['border-color: Highlight', /border-color:\s*Highlight\b/],
      ['box-shadow: none', /box-shadow:\s*none/],
    ];
    const missing = fills.flatMap(({ sheet, selectors, body }) =>
      required
        .filter(([, pattern]) => !pattern.test(body))
        .map(([declaration]) => `${sheet} ${selectors.join(', ')} lacks ${declaration}`)
    );
    expect(missing).toEqual([]);
  });

  it('only uses system colours, never colour literals, in forced-colors blocks', () => {
    for (const sheet of SHEETS) {
      for (const { body } of forcedRules(sheet)) {
        expect(body).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|var\(/i);
      }
    }
  });
});

/** A forced-colors rule later in `sheet` that lists every selector of `rule`. */
function laterCounterparts(sheet, rule) {
  const wanted = splitTop(rule.selectors, /,/).map(normalize);
  return forcedRules(sheet).filter(
    forced =>
      forced.index > rule.index && wanted.every(selector => forced.selectors.includes(selector))
  );
}

function authorRules(sheet) {
  return rules(sheet)
    .map((rule, index) => ({ ...rule, index }))
    .filter(rule => !isForced(rule.media));
}

const declarations = (body, property) =>
  body
    .split(';')
    .map(declaration => declaration.trim())
    .filter(declaration => new RegExp(`^${property}\\s*:`).test(declaration))
    .map(declaration => declaration.replace(/^[^:]+:\s*/, ''));

const SYSTEM_COLOR =
  /\b(?:Canvas|CanvasText|ButtonFace|ButtonText|ButtonBorder|Highlight|HighlightText|GrayText|LinkText)\b/;

const describeRule = (sheet, rule) => `${sheet} ${normalize(rule.selectors)}`;

describe('The table surface under forced colours (#262)', () => {
  // Chromium keeps a background-image list that holds a url(), and drops gradients. The sea
  // behind the board stayed dark, so icons in CanvasText vanished on it in a light palette, and
  // panels filled with the --panel gradient turned see-through over the board.
  const SURFACES = SHEETS.flatMap(sheet =>
    authorRules(sheet)
      .filter(({ body }) =>
        declarations(body, 'background(?:-image)?').some(value =>
          /url\(|var\(--panel\)/.test(value)
        )
      )
      .map(rule => ({ sheet, rule }))
  );

  it('finds the sea behind the board and the panels', () => {
    const found = SURFACES.map(({ sheet, rule }) => describeRule(sheet, rule));
    expect(found).toEqual(
      expect.arrayContaining([
        'tabletop.css #pixi-canvas.dw-in-play',
        'tabletop.css .tt-card',
        'tabletop.css .tt-sidebar',
        'home.css .home-sheet',
        'mapPreview.css .preview-card',
      ])
    );
  });

  it.each([
    ['hubs.css', '.hub-shell'],
    ['tabletop.css', '.tt-dock'],
  ])('%s %s is a surface too', (sheet, selector) => {
    expect(authorRules(sheet).some(rule => normalize(rule.selectors) === selector)).toBe(true);
  });

  const EXTRA = [
    ['hubs.css', '.hub-shell'],
    ['tabletop.css', '.tt-dock'],
  ].map(([sheet, selector]) => ({
    sheet,
    rule: authorRules(sheet).find(rule => normalize(rule.selectors) === selector),
  }));

  it('puts every surface on Canvas, with no image', () => {
    const missing = [...SURFACES, ...EXTRA]
      .filter(
        ({ sheet, rule }) =>
          !laterCounterparts(sheet, rule).some(({ body }) =>
            declarations(body, 'background').some(value => value === 'Canvas')
          )
      )
      .map(({ sheet, rule }) => describeRule(sheet, rule));
    expect(missing).toEqual([]);
  });

  it('outlines a borderless button whose fill is its only shape', () => {
    // Forced colours replace the fill, so `Run arena`, `Play` and the setting options read as
    // plain text unless they get a system-colour border.
    const filled = SHEETS.flatMap(sheet =>
      authorRules(sheet)
        .filter(
          ({ body }) =>
            declarations(body, 'border').some(value => /^(?:0|none)$/.test(value)) &&
            declarations(body, 'background').some(value => !/^(?:transparent|none)$/.test(value))
        )
        .map(rule => ({ sheet, rule }))
    );
    expect(filled.map(({ sheet, rule }) => describeRule(sheet, rule))).toEqual(
      expect.arrayContaining([
        'tabletop.css .dw-table .tt-gold, .dw-preview .tt-gold, .tt-button.tt-gold, .dw-home .home-primary',
        'dialogs.css .dw-set-opt',
      ])
    );
    const missing = filled
      .filter(
        ({ sheet, rule }) =>
          !laterCounterparts(sheet, rule).some(({ body }) =>
            declarations(body, 'border').some(
              value => /\bsolid\b/.test(value) && SYSTEM_COLOR.test(value)
            )
          )
      )
      .map(({ sheet, rule }) => describeRule(sheet, rule));
    expect(missing).toEqual([]);
  });

  it('lets a coloured icon follow the forced text colour', () => {
    // An SVG keeps a colour set on itself (preserve-parent-color), so a gold or lilac icon stayed
    // faint on a light Canvas. Each needs a later forced rule that inherits or picks a system colour.
    const icons = SHEETS.flatMap(sheet =>
      authorRules(sheet)
        .filter(({ body }) => declarations(body, 'color').length > 0)
        .flatMap(rule =>
          splitTop(rule.selectors, /,/)
            .filter(selector =>
              /(?:\.tt-icon|(?:^|\s)svg)(?::[\w-]+(?:\([^)]*\))?)*$/.test(selector)
            )
            .map(selector => ({ sheet, rule: { ...rule, selectors: selector } }))
        )
    );
    expect(icons.map(({ sheet, rule }) => describeRule(sheet, rule))).toEqual(
      expect.arrayContaining([
        'tabletop.css .tt-status > .tt-icon',
        'tabletop.css .tt-group .tt-icon:first-child',
        'replay.css .replay-summary > .tt-icon',
        'results.css .dw-report svg',
      ])
    );
    const missing = icons
      .filter(
        ({ sheet, rule }) =>
          !laterCounterparts(sheet, rule).some(({ body }) =>
            declarations(body, 'color').some(
              value => value === 'inherit' || SYSTEM_COLOR.test(value)
            )
          )
      )
      .map(({ sheet, rule }) => describeRule(sheet, rule));
    expect(missing).toEqual([]);
  });

  it('keeps the rules art accent on system colours', () => {
    const fig = forcedRules('dialogs.css').find(({ selectors }) =>
      selectors.includes('.dw-rules-fig')
    );
    expect(fig?.body).toMatch(/--lilac:\s*Highlight\b/);
    expect(fig?.body).toMatch(/--ui-table-base:\s*HighlightText\b/);
  });
});
