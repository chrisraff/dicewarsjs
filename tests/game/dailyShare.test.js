import { GAME_URL, formatDailyShare } from '../../src/game/dailyShare.js';

const result = { date: '2026-09-07', turns: 9, attacks: 37, captures: 36, streak: 3 };

afterEach(() => vi.unstubAllEnvs());

it('shares an English UTC date with streak and link even on the previous local day', () => {
  vi.stubEnv('TZ', 'America/Los_Angeles');
  expect(new Date('2026-09-07T00:00:00Z').getDate()).toBe(6);
  expect(formatDailyShare({ ...result, won: true }).split('\n')).toEqual([
    'Dice Wars Daily · Sep 7, 2026',
    'Won in 9 turns · 36/37 attacks won',
    'Streak: 3 days',
    'https://dicewars.cc/',
  ]);
});

it('distinguishes a draw from an elimination without board spoilers', () => {
  for (const [drew, outcome] of [
    [true, 'Draw after'],
    [false, 'Eliminated after'],
  ]) {
    const text = formatDailyShare({ ...result, won: false, drew });
    expect(text.split('\n')[1]).toBe(`${outcome} 9 turns · 36/37 attacks won`);
    expect(text).not.toMatch(/territor|land|player|seat|map/i);
  }
});

it('uses singular turn and omits streaks below two days', () => {
  for (const streak of [undefined, 0, 1]) {
    const lines = formatDailyShare({ ...result, won: true, turns: 1, streak }).split('\n');
    expect(lines).toHaveLength(3);
    expect(lines[1]).toBe('Won in 1 turn · 36/37 attacks won');
    expect(lines.at(-1)).toBe(GAME_URL);
  }
});
