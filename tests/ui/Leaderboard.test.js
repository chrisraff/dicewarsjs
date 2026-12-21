// @vitest-environment jsdom
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { Leaderboard } from '../../src/ui/Leaderboard.jsx';
import { readSheet, declaredOnce, resolveColor } from '../helpers/cssSheets.js';
import { click, uiHost } from './fixtures.js';
import { THEMES } from '../../src/renderer/themes.js';
import { contrast, surface, WCAG } from '../helpers/contrast.js';
import { accessibleName, spokenWords, visibleText } from '../helpers/labelInName.js';

const sheet = readSheet('leaderboard');
const container = uiHost();

function renderLeaderboard(props) {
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

it.each([
  [30, 0, '30 error turns'],
  [0, 12, '12 invalid moves'],
  [0, 0, 'unreliable'],
])('flags only the broken bot (%d errors, %d invalid moves)', (errors, invalidMoves, reason) => {
  renderLeaderboard({
    bots,
    flagged: [{ name: 'Broken', errors, invalidMoves, errorFraction: 1 }],
  });
  expect(row('Broken').matches('.lb-flagged')).toBe(true);
  expect(row('Broken').querySelector('.lb-flag[title]').textContent).toBe(`⚠ ${reason}`);
  expect(row('Healthy').matches('.lb-flagged')).toBe(false);
  expect(row('Healthy').querySelector('.lb-flag')).toBeNull();
});

it.each(Object.entries(THEMES))(
  'keeps %s flags legible at both ends of the gradient',
  (_, theme) => {
    const vars = { '--ui-danger': theme.uiDanger, '--ui-text': theme.uiText };
    const ink = resolveColor(declaredOnce('leaderboard', '.lb-flag', 'color'), vars);
    const tint = resolveColor(declaredOnce('leaderboard', '.lb-flagged', 'background'), vars);
    for (const panel of [theme.uiTableSurface, theme.uiTableBase]) {
      expect(contrast(ink, panel)).toBeGreaterThanOrEqual(WCAG.AA_TEXT);
      expect(contrast(ink, surface(panel, tint))).toBeGreaterThanOrEqual(WCAG.AA_TEXT);
    }
  }
);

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
    click(derived);
    expect(derived.parentElement.getAttribute('aria-sort')).toBe('ascending');
    const reset = container.querySelector('.lb-order');
    expect(reset.textContent).toContain('average placement');
    click(reset);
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

  it('sorts by ELO and name, retaining competition ranks and a single active header', () => {
    renderLeaderboard({ bots: sortBots });
    expect(header('#').querySelector('button')).toBeNull();
    expect(names()).toEqual(ELO_DESC);
    expect(header('ELO').getAttribute('aria-sort')).toBe('descending');
    click(header('ELO').querySelector('button'));
    expect(names()).toEqual(ELO_ASC);
    expect(visibleText(header('ELO'))).toBe('ELO ▲');

    const byName = header('Bot').querySelector('button');
    click(byName);
    expect(names()).toEqual(BY_NAME);
    expect(visibleText(header('ELO'))).toBe('ELO');
    expect(header('Bot').getAttribute('aria-sort')).toBe('ascending');
    expect(container.querySelectorAll('th[aria-sort]')).toHaveLength(1);
    expect(row('Cobalt').cells[0].textContent).toBe('1');
    click(byName);
    expect(names()).toEqual([...BY_NAME].reverse());
    expect(visibleText(header('Bot'))).toBe('Bot ▼');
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
