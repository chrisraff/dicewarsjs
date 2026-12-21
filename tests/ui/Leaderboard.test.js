// @vitest-environment jsdom
/**
 * Leaderboard tests — the broken-bot flag badge (#92 item 2), whose flag decision lives in
 * the JS layer (reportBotErrors) so this component only displays the `flagged` prop; the
 * phone layout (#222 item 2); and the sort headers, the table's one interactive behavior.
 * jsdom does no layout and evaluates no media queries, so the phone block pins the
 * structure and the stylesheet text rather than measuring widths.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { Leaderboard } from '../../src/ui/Leaderboard.jsx';
import { applyThemeVars, hexToRgba } from '../../src/ui/applyThemeVars.js';
import { THEMES } from '../../src/renderer/themes.js';
import { contrast, surface, WCAG } from '../helpers/contrast.js';
import { accessibleName, spokenWords, visibleText } from '../helpers/labelInName.js';

const sheet = readFileSync(resolve('src/ui/leaderboard.css'), 'utf8');
let container;

function renderLeaderboard(props) {
  container = document.createElement('div');
  document.body.appendChild(container);
  act(() => render(h(Leaderboard, props), container));
}

function row(name) {
  return [...container.querySelectorAll('tbody tr')].find(tr => tr.textContent.includes(name));
}

/** Visible header label with the sort indicator stripped — the sorted column carries ▲/▼. */
const label = th =>
  visibleText(th)
    .replace(/[\u25B2\u25BC]/g, '')
    .trim();

const bots = [
  { name: 'Healthy', elo: 1300, wins: 20, gamesPlayed: 40, avgPlacement: 2.1, attackWinRate: 0.55 },
  { name: 'Broken', elo: 900, wins: 0, gamesPlayed: 40, avgPlacement: 6.9, attackWinRate: 0 },
];

afterEach(() => {
  if (container) {
    act(() => render(null, container));
    if (container.parentNode) document.body.removeChild(container);
    container = null;
  }
});

describe('Leaderboard flag badge', () => {
  it('renders no badge when nothing is flagged', () => {
    renderLeaderboard({ bots });
    expect(container.textContent).not.toContain('⚠');
  });

  it('renders no badge when flagged is omitted entirely', () => {
    renderLeaderboard({ bots });
    expect(container.querySelectorAll('tbody tr')).toHaveLength(2);
    expect(container.textContent).not.toContain('error turn');
  });

  it('badges a flagged bot with its error-turn count and leaves healthy rows unmarked', () => {
    renderLeaderboard({
      bots,
      flagged: [{ name: 'Broken', errors: 30, invalidMoves: 0, errorFraction: 1 }],
    });

    const broken = row('Broken');
    expect(broken.textContent).toContain('⚠');
    expect(broken.textContent).toContain('30 error turns');

    expect(row('Healthy').textContent).not.toContain('⚠');
  });

  it('describes an invalid-move-only flag by its invalid-move count, not "0 error turns"', () => {
    renderLeaderboard({
      bots,
      flagged: [{ name: 'Broken', errors: 0, invalidMoves: 12, errorFraction: 1 }],
    });

    const broken = row('Broken');
    expect(broken.textContent).toContain('12 invalid moves');
    expect(broken.textContent).not.toContain('error turns');
  });

  it('gives a flagged row a distinct background so it reads as unreliable', () => {
    renderLeaderboard({
      bots,
      flagged: [{ name: 'Broken', errors: 30, invalidMoves: 0, errorFraction: 1 }],
    });
    // The exact wash is pinned in the danger-color describe below; here just assert the
    // flagged row is styled and the healthy one is not.
    expect(row('Broken').classList.contains('lb-flagged')).toBe(true);
    expect(row('Healthy').classList.contains('lb-flagged')).toBe(false);
  });
});

describe('Leaderboard flag badge — danger color (#220)', () => {
  /** The badge is the only element in a row carrying the explanatory tooltip. */
  const badge = name => row(name).querySelector('span[title]');

  const flagOne = () =>
    renderLeaderboard({
      bots,
      flagged: [{ name: 'Broken', errors: 30, invalidMoves: 0, errorFraction: 1 }],
    });

  it('paints the badge from the theme token, not a literal red', () => {
    flagOne();
    expect(badge('Broken').classList.contains('lb-flag')).toBe(true);
    expect(sheet).toContain('color: color-mix(in srgb, var(--ui-danger) 54%, var(--ui-text));');
    expect(sheet).toContain('border: 1px solid var(--ui-danger);');
  });

  it('keeps the dark theme looking exactly as it shipped', () => {
    expect(THEMES.dark.uiDanger).toBe('#e5534b');
  });

  it.each(['dark', 'light'])('keeps %s flags legible at both ends of the panel gradient', name => {
    flagOne();
    expect(row('Broken').classList.contains('lb-flagged')).toBe(true);
    expect(sheet).toMatch(/\.lb-flagged\s*\{\s*background: var\(--ui-danger-soft\)/);
    const el = document.createElement('div');
    applyThemeVars(name, { root: el, body: document.createElement('div') });
    const rowWash = el.style.getPropertyValue('--ui-danger-soft');
    const theme = THEMES[name];
    const ink = surface(theme.uiText, hexToRgba(theme.uiDanger, 0.54));
    for (const panel of [theme.uiTableSurface, theme.uiTableBase]) {
      expect(contrast(ink, panel)).toBeGreaterThanOrEqual(WCAG.AA_TEXT);
      expect(contrast(ink, surface(panel, rowWash))).toBeGreaterThanOrEqual(WCAG.AA_TEXT);
    }
    expect(theme.uiDanger).not.toBe(theme.uiAccent);
  });

  it('separates the light danger red from the light accent, its nearest neighbour', () => {
    /*
     * The light accent is a crimson barely a dozen degrees of hue off a plain red, so the
     * light danger is pushed darker as well as warmer — a lightness step still reads at
     * badge size where a hue step alone might not. The dark pair is separated by hue only
     * (1.03:1); that is the shipped look and stays untouched.
     */
    expect(contrast(THEMES.light.uiDanger, THEMES.light.uiAccent)).toBeGreaterThan(1.1);
  });
});

/*
 * The flagged row's wash is the token's only consumer, so its plumbing is pinned here,
 * beside the contrast measurements it exists for, rather than in the shared theming tests.
 */
describe('--ui-danger-soft plumbing (#220 item 5)', () => {
  it.each(['dark', 'light'])('applyThemeVars derives it from the %s danger color', name => {
    const el = document.createElement('div');
    applyThemeVars(name, { root: el, body: document.createElement('div') });
    const wash = el.style.getPropertyValue('--ui-danger-soft');
    expect(wash).not.toMatch(/undefined/);
    expect(wash).toBe(hexToRgba(THEMES[name].uiDanger, 0.1));
  });

  it('is seeded in the index.html :root block for the first paint', () => {
    /*
     * Resolve from the repo root (vitest's cwd); import.meta.url is not a file: URL under
     * the jsdom environment. index.html seeds the dark palette before main.jsx runs, so a
     * missing seed means flagged rows flash unwashed on load.
     */
    const indexHtml = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8');
    expect(indexHtml).toContain(`--ui-danger-soft: ${hexToRgba(THEMES.dark.uiDanger, 0.1)};`);
  });
});

describe('Leaderboard at phone widths', () => {
  it('keeps excess width inside the standings panel', () => {
    renderLeaderboard({ bots });
    const table = container.querySelector('table');
    expect(table.parentElement.classList.contains('dw-lb-scroll')).toBe(true);
    expect(sheet).toMatch(/\.dw-lb-scroll\s*\{[^}]*width: 100%;[^}]*overflow-x: auto;/);
    expect(sheet).toContain('container: standings / inline-size;');
  });

  it('only hides secondary metrics, including each corresponding cell', () => {
    renderLeaderboard({ bots });
    const columns = [...container.querySelectorAll('th')];
    expect(columns.filter(th => th.classList.contains('dw-lb-derived')).map(label)).toEqual([
      'Avg place',
      'Atk%',
    ]);
    expect(columns.filter(th => !th.classList.contains('dw-lb-derived')).map(label)).toEqual([
      '#',
      'Bot',
      'ELO',
      'W',
      'GP',
      'Win%',
    ]);
    for (const tr of container.querySelectorAll('tbody tr')) {
      expect(tr.cells).toHaveLength(columns.length);
      columns.forEach((col, i) => expect(tr.cells[i].className).toBe(col.className));
    }
    expect(sheet).toMatch(
      /@container standings \(width < 560px\)\s*\{\s*\.dw-lb-scroll \.dw-lb-derived\s*\{\s*display: none;/
    );
    expect(sheet).toMatch(/@container standings \(width < 420px\)[\s\S]*?padding-inline: 0\.14em/);
  });

  it('explains a hidden sort after rotation and allows a reset to Elo', () => {
    renderLeaderboard({ bots });
    const derived = container.querySelector('.dw-lb-derived button');
    act(() => derived.click());
    expect(derived.parentElement.getAttribute('aria-sort')).toBe('ascending');
    const reset = container.querySelector('.lb-order');
    expect(reset.textContent).toContain('average placement');
    act(() => reset.click());
    expect(container.querySelector('.lb-order')).toBeNull();
    expect(label(container.querySelector('th[aria-sort]'))).toBe('ELO');
  });

  it('uses actual tournament points and omits unavailable placement and attack rates', () => {
    renderLeaderboard({
      bots: [
        { name: 'Winner', elo: 1180, points: 9, gamesPlayed: 5, wins: 3 },
        { name: 'Runner-up', elo: 1200, points: 6, gamesPlayed: 5, wins: 2 },
      ],
    });
    expect(container.querySelector('tbody tr')).toBe(row('Winner'));
    expect(label(container.querySelector('th[aria-sort]'))).toBe('Pts');
    expect(container.querySelector('.dw-lb-derived')).toBeNull();
    expect(container.textContent).not.toContain('NaN');
  });

  it('does not divide by zero for bots that played no games', () => {
    renderLeaderboard({ bots: [{ ...bots[0], gamesPlayed: 0, wins: 0 }] });
    expect(row('Healthy').textContent).toContain('0.0%');
  });

  it('handles an empty field without rendering an empty table', () => {
    renderLeaderboard({ bots: [] });
    expect(container.querySelector('table')).toBeNull();
  });
});

describe('Leaderboard sorting', () => {
  const sortBots = [
    { name: 'Beryl', elo: 1000, wins: 12, gamesPlayed: 40, avgPlacement: 3.1, attackWinRate: 0.4 },
    { name: 'Cobalt', elo: 1200, wins: 25, gamesPlayed: 40, avgPlacement: 1.8, attackWinRate: 0.6 },
    { name: 'Amber', elo: 1100, wins: 18, gamesPlayed: 40, avgPlacement: 2.4, attackWinRate: 0.5 },
  ];

  const header = text => [...container.querySelectorAll('thead th')].find(th => label(th) === text);

  /** The rendered order, read off the Bot column. */
  const names = () =>
    [...container.querySelectorAll('tbody tr')].map(tr => tr.children[1].textContent.trim());

  const ELO_DESC = ['Cobalt', 'Amber', 'Beryl'];
  const ELO_ASC = ['Beryl', 'Amber', 'Cobalt'];
  const BY_NAME = ['Amber', 'Beryl', 'Cobalt'];

  it('opens on ELO, strongest first — the ranking the screens are for', () => {
    renderLeaderboard({ bots: sortBots });
    expect(names()).toEqual(ELO_DESC);
    expect(visibleText(header('ELO'))).toBe('ELO \u25BC');
  });

  it('reverses the rows when the sorted header is clicked, and back on the next click', () => {
    renderLeaderboard({ bots: sortBots });

    act(() => header('ELO').querySelector('button').click());
    expect(names()).toEqual(ELO_ASC);
    expect(visibleText(header('ELO'))).toBe('ELO \u25B2');

    act(() => header('ELO').querySelector('button').click());
    expect(names()).toEqual(ELO_DESC);
    expect(visibleText(header('ELO'))).toBe('ELO \u25BC');
  });

  /*
   * Bot is the one string column, so it takes the `localeCompare` branch rather than the
   * numeric subtraction — and the one column that opens ascending, A-Z being the useful way
   * to read a name list where a high ELO is the useful way to read a ranking.
   */
  it('sorts the Bot column alphabetically, A-Z on the first click and Z-A on the second', () => {
    renderLeaderboard({ bots: sortBots });

    act(() => header('Bot').querySelector('button').click());
    expect(names()).toEqual(BY_NAME);
    expect(visibleText(header('Bot'))).toBe('Bot \u25B2');
    // The indicator moves with the sort: two arrows would name two sorted columns.
    expect(visibleText(header('ELO'))).toBe('ELO');

    act(() => header('Bot').querySelector('button').click());
    expect(names()).toEqual([...BY_NAME].reverse());
    expect(visibleText(header('Bot'))).toBe('Bot \u25BC');
  });

  it('uses a native sort button, keeps ranks stable and exposes the active sort', () => {
    renderLeaderboard({ bots: sortBots });
    expect(header('ELO').getAttribute('aria-sort')).toBe('descending');
    expect(header('Bot').hasAttribute('aria-sort')).toBe(false);
    act(() => header('Bot').querySelector('button').click());
    expect(header('Bot').getAttribute('aria-sort')).toBe('ascending');
    expect(header('ELO').hasAttribute('aria-sort')).toBe(false);
    expect(row('Cobalt').cells[0].textContent).toBe('1');
    expect(container.querySelectorAll('thead th[aria-sort]')).toHaveLength(1);
    expect(sheet).toContain('th[aria-sort]');
  });

  it('ignores a click on the unsortable # header', () => {
    renderLeaderboard({ bots: sortBots });
    expect(header('#').querySelector('button')).toBeNull();
    expect(header('ELO').querySelector('button')).toBeTruthy();

    act(() => header('#').click());
    expect(names()).toEqual(ELO_DESC);
    expect(visibleText(header('#'))).toBe('#');
    expect(visibleText(header('ELO'))).toBe('ELO \u25BC');
  });
});

describe('Leaderboard sort headers: label in name (#253)', () => {
  it('starts each sort button name with its visible abbreviation, then spells it out', () => {
    renderLeaderboard({ bots });
    const buttons = [...container.querySelectorAll('thead button')];
    expect(buttons.length).toBeGreaterThan(1);
    for (const button of buttons) {
      const visible = spokenWords(visibleText(button));
      expect(visible).not.toBe('');
      expect(`| ${spokenWords(accessibleName(button))}`).toContain(`| ${visible}`);
    }
    const wins = buttons.find(button => label(button) === 'W');
    expect(accessibleName(wins)).toBe('W, Wins');
    expect(wins.title).toBe('Wins');
  });
});
