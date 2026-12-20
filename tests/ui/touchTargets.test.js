/**
 * jsdom cannot measure layout. Pin the touch sizes in the external sheets,
 * including any compact overrides. Desktop and touch now share these floors.
 */
import { readFileSync } from 'node:fs';

/**
 * Every style rule in source order, with the at-rule it sits in (null at the
 * top level), so a pin can ask which declaration wins on equal specificity.
 */
function rules(sheet) {
  const css = readFileSync(`src/ui/${sheet}.css`, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const out = [];
  const preludes = [];
  let start = 0;
  for (let i = 0; i < css.length; i += 1) {
    if (css[i] === '{') {
      preludes.push(css.slice(start, i).trim());
      start = i + 1;
    } else if (css[i] === '}') {
      const selectors = preludes.pop();
      const media = preludes.at(-1) ?? null;
      if (!selectors.startsWith('@')) out.push({ selectors, body: css.slice(start, i), media });
      start = i + 1;
    }
  }
  return out;
}

function pick(body, property) {
  return body
    .split(';')
    .map(rule => rule.trim())
    .filter(declaration => declaration.startsWith(`${property}:`))
    .map(declaration => declaration.slice(property.length + 1).trim());
}

function declarations(sheet, selector, property) {
  return rules(sheet)
    .filter(({ selectors }) => selectors.split(',').some(name => name.trim() === selector))
    .flatMap(({ body, media }) => pick(body, property).map(value => ({ value, media })));
}

function values(sheet, selector, property) {
  return declarations(sheet, selector, property).map(({ value }) => value);
}

/** The guaranteed lower bound of `NNpx`, `max(NNpx, …)` or `clamp(NNpx, …)`. */
function px(value) {
  return Number(value.match(/^(?:max\(|clamp\()?([0-9]+)px/)?.[1]);
}

describe('Tabletop touch targets', () => {
  it.each([
    ['home', '.home-choices', 40],
    ['home', '.home-options .home-choices', 40],
    ['home', '.custom-luck .home-choices', 40],
    ['home', '.home-options .home-primary', 44],
    ['home', '.home-sizes', 40],
    ['home', '.home-footer .dw-footlink', 40],
    ['home', '.home-help', 40],
    ['home', '.home-close', 40],
    ['dailyChallenge', '.home-daily .daily-tile', 44],
    ['tabletop', '.tt-button', 44],
    ['tabletop', '.tt-button.tt-small', 40],
    ['tabletop', '.tt-home', 40],
    ['tabletop', '.dw-table .tt-rules', 40],
    ['mapPreview', '.preview-back', 44],
    ['mapPreview', '.dw-preview-actions button', 44],
    ['dialogs', '.dw-set-opt', 44],
    ['dialogs', '.dw-rules-close', 44],
    ['results', '.dw-share-btn', 44],
    ['results', '.dw-daily-name', 44],
    ['hubs', '.dw-tab', 40],
    ['hubs', '.hub-submit', 44],
    ['competition', '.bot-entry', 44],
    ['competition', '.bot-choices button', 40],
    ['leaderboard', '.dw-lb-scroll th button', 44],
    ['leaderboard', '.lb-matches summary', 44],
  ])('%s keeps %s at least %ipx tall', (sheet, selector, minimum) => {
    const heights = values(sheet, selector, 'min-height');
    expect(heights.length).toBeGreaterThan(0);
    for (const value of heights) {
      expect(px(value)).toBeGreaterThanOrEqual(minimum);
    }
  });

  it.each(['.dw-table .tt-round-button', '.tt-settings .dw-set-die'])(
    'keeps the round %s at least 40px square',
    selector => {
      for (const property of ['width', 'height']) {
        const sizes = values('tabletop', selector, property);
        expect(sizes.length).toBeGreaterThan(0);
        for (const value of sizes) expect(px(value)).toBeGreaterThanOrEqual(40);
      }
    }
  );

  it('sizes Roll dice and End turn from an --action that never drops below 40px', () => {
    const actions = rules('tabletop').flatMap(({ body }) => pick(body, '--action'));
    expect(actions.length).toBeGreaterThan(0);
    for (const value of actions) expect(px(value)).toBeGreaterThanOrEqual(40);
    // The phone layout's 100% fills the dock row that --action sizes.
    expect(values('tabletop', '.dw-table .tt-action', 'height')).toEqual(['var(--action)', '100%']);
    expect(values('tabletop', '.tt-dock[data-acting]', 'grid-template-rows')).toEqual([
      'minmax(0, 1fr) var(--action)',
    ]);
  });

  it('lets the coarse-pointer floor win for the Clear button', () => {
    // Every rule for this selector ties on specificity, so the last min-height in the sheet wins
    // wherever its media query matches. A later one, even in a landscape block, undoes the floor.
    const last = declarations('tabletop', '.dw-table .tt-clear', 'min-height').at(-1);
    expect(last?.media).toBe('@media (pointer: coarse)');
    expect(px(last.value)).toBeGreaterThanOrEqual(40);
    // A more specific rule for the button would win regardless of order.
    const others = rules('tabletop').flatMap(({ selectors, body }) =>
      selectors
        .split(',')
        .map(name => name.trim())
        .some(name => name !== '.dw-table .tt-clear' && /\.tt-clear(?![\w-])[^\s>+~]*$/.test(name))
        ? pick(body, 'min-height')
        : []
    );
    for (const value of others) expect(px(value)).toBeGreaterThanOrEqual(40);
  });

  it('reserves a square for the Rules close control', () => {
    expect(values('dialogs', '.dw-rules-close', 'min-width')).toEqual(['44px']);
  });

  it('sizes replay speed and sharing controls even in landscape', () => {
    expect(values('replay', '.replay-deck', '--button-size')).toEqual(['44px', '40px']);
    for (const selector of ['.replay-speed button', '.replay-deck .replay-copy']) {
      expect(values('replay', selector, 'min-height')).toEqual(['var(--button-size)']);
    }
  });

  it('sets an explicit height on native WebKit selects and avoids zooming the daily input', () => {
    expect(values('home', '.custom-seat select', 'height')).toEqual(['40px']);
    expect(values('results', '.dw-daily-name', 'font-size')).toEqual(['16px']);
  });
});
