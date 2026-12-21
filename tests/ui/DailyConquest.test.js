// @vitest-environment jsdom
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { mockDialogs } from '../helpers/dialog.js';
import { App } from '../../src/ui/App.jsx';
import { click, uiHost } from './fixtures.js';
import { DailyChallengeCard } from '../../src/ui/DailyChallengeCard.jsx';
import { GameHUD } from '../../src/ui/GameHUD.jsx';
import { MatchReport } from '../../src/ui/MatchReport.jsx';
import { MapPreview } from '../../src/ui/MapPreview.jsx';
import { createGameStore } from '../../src/store/GameStore.js';
import { createDailyChallenge } from '../../src/game/dailyChallenge.js';
import { DAILY_STORAGE_KEY, readDailyRecord } from '../../src/store/dailyRecords.js';
import { fetchDailyLeaderboard, isLeaderboardEnabled } from '../../src/game/dailyLeaderboard.js';
import { createMatchJournal, finishMatchJournal } from '../../src/game/matchJournal.js';
import { createGame } from '../../src/engine/index.js';

vi.mock('../../src/store/dailyRecords.js', () => ({
  DAILY_STORAGE_KEY: 'dicewars_daily_v1',
  readDailyRecord: vi.fn(),
}));

vi.mock('../../src/game/dailyLeaderboard.js', () => ({
  isLeaderboardEnabled: vi.fn(() => false),
  fetchDailyLeaderboard: vi.fn(),
}));

mockDialogs();

const today = '2026-09-07';
const tomorrow = '2026-09-08';
const noRecord = { record: null, available: true, streak: 0 };
const record = (official, streak = 1) => ({
  record: { official: { attacks: 20, captures: 15, submission: null, ...official }, practice: 0 },
  available: true,
  streak,
});

const host = uiHost();
const find = selector => host.querySelector(selector);
const mount = (component, props) => act(() => render(h(component, props), host));
const tile = () => find('button[aria-labelledby="dw-daily-title"]');
const subtitle = () => find('#dw-daily-subtitle').textContent;
const dialog = () => find('dialog[open][aria-label="Daily Conquest"]');
const play = () => dialog().querySelector('.home-primary');
const tick = () => act(() => vi.advanceTimersByTime(60000));

function openDaily() {
  const onStart = vi.fn();
  mount(DailyChallengeCard, { onStart });
  click(tile());
  return onStart;
}

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-09-07T23:59:00Z'));
  readDailyRecord.mockReturnValue(noRecord);
  isLeaderboardEnabled.mockReturnValue(false);
  fetchDailyLeaderboard.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('daily setup', () => {
  it('explains the scored attempt and waits for Play daily before starting the fixed board', () => {
    const controller = { startDailyGame: vi.fn(), startNewGame: vi.fn() };
    mount(App, { store: createGameStore(), controller });
    const heading = find('#dw-daily-title');
    expect(heading.tagName).toBe('H2');
    expect(heading.textContent).toBe('Daily Conquest');
    expect(tile().closest('section').getAttribute('aria-labelledby')).toBe(heading.id);
    expect(tile().getAttribute('aria-haspopup')).toBe('dialog');
    const description = document.getElementById(tile().getAttribute('aria-describedby'));
    expect(description.textContent).toBe('One map for everyone');
    expect(dialog()).toBeNull();
    click(tile());
    expect(controller.startDailyGame).not.toHaveBeenCalled();
    expect(find('time').getAttribute('datetime')).toBe(today);
    for (const detail of [
      'New board at 00:00 UTC',
      '4 players · Small · Standard · Fair dice',
      'same board and the same dice',
      'Win in as few turns as you can',
      'Your first finished run is the scored one',
      'Practice runs don’t count.',
    ])
      expect(dialog().textContent).toContain(detail);
    expect(play().textContent).toBe('Play daily');
    click(play());
    expect(controller.startDailyGame).toHaveBeenCalledExactlyOnceWith(today);
    expect(controller.startNewGame).not.toHaveBeenCalled();
    expect(dialog()).toBeNull();
    expect(fetchDailyLeaderboard).not.toHaveBeenCalled();
  });

  it('keeps an active streak before playing and allows both ways to dismiss', () => {
    readDailyRecord.mockReturnValue({ ...noRecord, streak: 4 });
    const start = openDaily();
    expect(dialog().textContent).toContain('Streak: 4 days');
    click(find('[aria-label="Close Daily Conquest"]'));
    expect(dialog()).toBeNull();
    click(tile());
    act(() => dialog().dispatchEvent(new Event('cancel', { cancelable: true })));
    expect(dialog()).toBeNull();
    expect(start).not.toHaveBeenCalled();
  });

  it.each([
    [
      { won: true, turns: 9, submission: { name: 'ACE', rank: 4 } },
      'Won in 9 turns',
      'won in 9 turns',
    ],
    [{ won: false, drew: true, turns: 60 }, 'Draw', 'a draw after 60 turns'],
    [{ won: false, turns: 15 }, 'Eliminated', 'eliminated after 15 turns'],
  ])('offers only practice after %j', (official, label, summary) => {
    readDailyRecord.mockReturnValue(record(official, official.won ? 3 : 1));
    const start = openDaily();
    expect(subtitle()).toBe(`${label} · Practice`);
    expect(dialog().textContent).toContain(`Today: ${summary}`);
    expect(dialog().textContent).toContain('Practice runs don’t count.');
    if (official.won) {
      expect(dialog().textContent).toContain('Streak: 3 days');
      expect(dialog().textContent).toContain('Posted as ACE · #4');
    } else expect(dialog().textContent).not.toContain('Streak:');
    expect(play().textContent).toBe('Practice');
    click(play());
    expect(start).toHaveBeenCalledExactlyOnceWith(today);
  });

  it('warns when storage is unavailable and still starts the game', () => {
    readDailyRecord.mockReturnValue({ ...noRecord, available: false });
    const start = openDaily();
    expect(dialog().textContent).toContain('Personal results can’t be saved in this browser.');
    click(play());
    expect(start).toHaveBeenCalledWith(today);
  });
});

describe('daily standings', () => {
  const page = {
    date: today,
    entries: ['ACE', 'BEE', 'CEE', 'DEE'].map((name, i) => ({ rank: i + 1, name, turns: i + 7 })),
    totals: { finished: 12, won: 5 },
  };
  const empty = { date: today, entries: [], totals: { finished: 0, won: 0 } };
  const board = () => find('.dw-daily-board').textContent;
  const flush = () =>
    act(async () => {
      await Promise.resolve();
    });
  beforeEach(() => {
    isLeaderboardEnabled.mockReturnValue(true);
  });

  it('names the top three and shows the day’s totals', async () => {
    fetchDailyLeaderboard.mockResolvedValue(page);
    openDaily();
    await flush();
    expect(fetchDailyLeaderboard).toHaveBeenCalledWith(today);
    expect(find('ol').getAttribute('aria-label')).toBe('Today’s top three');
    expect(find('ol').children).toHaveLength(3);
    expect(board()).toContain('ACE');
    expect(board()).toContain('7 turns');
    expect(board()).not.toContain('DEE');
    expect(board()).toContain('12 finished today · 5 won');
  });

  it('shows totals before the first win', async () => {
    fetchDailyLeaderboard.mockResolvedValue({ ...empty, totals: { finished: 4, won: 0 } });
    openDaily();
    await flush();
    expect(board()).toContain('4 finished today · 0 won');
    expect(find('ol')).toBeNull();
  });

  it.each(['network', 'disabled'])(
    'keeps the slot clear on %s errors and warns at most once',
    async code => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const failure = Object.assign(new Error('offline'), { code });
      fetchDailyLeaderboard.mockRejectedValue(failure);
      openDaily();
      await flush();
      expect(board()).toBe('');
      expect(play().textContent).toBe('Play daily');
      tick();
      await flush();
      expect(fetchDailyLeaderboard).toHaveBeenCalledTimes(2);
      if (code === 'disabled') expect(warn).not.toHaveBeenCalled();
      else
        expect(warn).toHaveBeenCalledExactlyOnceWith(
          '[Daily Conquest] leaderboard unavailable:',
          failure
        );
    }
  );

  it('ignores late responses from yesterday after midnight', async () => {
    let finishYesterday;
    const yesterday = new Promise(resolve => {
      finishYesterday = resolve;
    });
    fetchDailyLeaderboard
      .mockReturnValueOnce(yesterday)
      .mockResolvedValueOnce({ ...empty, date: tomorrow });
    openDaily();
    expect(board()).toBe('');
    tick();
    await flush();
    expect(fetchDailyLeaderboard).toHaveBeenLastCalledWith(tomorrow);
    expect(board()).toBe('Nobody has finished today yet.');
    finishYesterday(page);
    await flush();
    expect(board()).toBe('Nobody has finished today yet.');
  });
});

describe('daily rollover', () => {
  it.each(['timer', 'opening details', 'starting play'])(
    'refreshes stale practice results on %s',
    trigger => {
      readDailyRecord.mockReturnValue(record({ won: true, turns: 1 }));
      const onStart = vi.fn();
      mount(DailyChallengeCard, { onStart });
      expect(subtitle()).toBe('Won in 1 turn · Practice');
      if (trigger !== 'opening details') click(tile());
      readDailyRecord.mockReturnValue(noRecord);
      if (trigger === 'timer') tick();
      else vi.setSystemTime(new Date('2026-09-08T00:00:20Z'));
      if (trigger === 'opening details') click(tile());
      if (trigger === 'starting play') {
        click(play());
        click(tile());
      }
      expect(subtitle()).toBe('One map for everyone');
      expect(find('time').getAttribute('datetime')).toBe(tomorrow);
      expect(play().textContent).toBe('Play daily');
      expect(dialog().textContent).not.toContain('Today: won');
      if (trigger !== 'starting play') click(play());
      expect(onStart).toHaveBeenCalledExactlyOnceWith(tomorrow);
    }
  );

  it('skips midday ticks and unrelated writes but refreshes on record changes, a clear or focus', () => {
    const write = key => act(() => window.dispatchEvent(new StorageEvent('storage', { key })));
    vi.setSystemTime(new Date('2026-09-07T12:00:00Z'));
    openDaily();
    readDailyRecord.mockClear();
    readDailyRecord.mockReturnValue(record({ won: false, turns: 12 }));
    tick();
    write('dicewars_daily_name');
    expect(readDailyRecord).not.toHaveBeenCalled();
    write(DAILY_STORAGE_KEY);
    expect(dialog().textContent).toContain('Today: eliminated after 12 turns');
    expect(play().textContent).toBe('Practice');
    readDailyRecord.mockReturnValue(noRecord);
    write(null);
    expect(play().textContent).toBe('Play daily');
    readDailyRecord.mockReturnValue(record({ won: true, turns: 4 }));
    act(() => window.dispatchEvent(new Event('focus')));
    expect(dialog().textContent).toContain('Today: won in 4 turns');
  });
});

it.each([true, false])(
  'shows the daily rules and practice=%s from map preview through AI turns',
  practice => {
    const dailyChallenge = { ...createDailyChallenge(today), practice };
    const store = createGameStore({
      dailyChallenge,
      config: { playerCount: 8, mapSize: 'large', difficulty: 'hard' },
    });
    mount(MapPreview, { store });
    expect(host.textContent).toContain('4 players · small map · standard');
    expect(find('h1').textContent).toBe('Daily Conquest');
    expect(host.textContent).toContain('Sep 7');
    expect(find('.preview-new')).toBeNull();
    expect(find('.dw-preview-actions').textContent).toBe('Play');
    expect(host.textContent.includes('Practice run · not scored')).toBe(practice);
    const game = createGame({ seed: 17, playerCount: 4 });
    act(() => store.setState({ screen: 'playing', gameState: game }));
    mount(GameHUD, { store, controller: {} });
    const label = practice ? 'Daily · Sep 7 · Practice' : 'Daily · Sep 7';
    expect(find('.tt-daily').textContent).toBe(label);
    act(() => store.setState({ gameState: { ...game, turnNumber: 6, currentPlayerIndex: 1 } }));
    expect(find('.tt-daily').textContent).toBe(label);
    expect(find('.tt-round').textContent).toContain('Round 7');
  }
);

it('labels a zero-turn loss and keeps its chart and reinforcement counts meaningful', () => {
  const state = createGame({ seed: 17, playerCount: 4 });
  const journal = finishMatchJournal(createMatchJournal(state, 0), {
    ...state,
    players: [{ ...state.players[0], territoryCount: 0 }],
    winner: 1,
  });
  mount(MatchReport, {
    journal,
    daily: createDailyChallenge(today),
    dailyResult: { available: false },
  });
  const chart = find('svg[role="img"]');
  expect(chart.getAttribute('aria-label')).toContain('after each of your turns');
  expect(chart.getAttribute('aria-label')).toContain('finished with 0');
  expect(find('figcaption').textContent).toContain('Land after each of your turns');
  expect(chart.innerHTML).not.toMatch(/NaN|Infinity/);
  const end = chart.querySelector('circle');
  const [x, y] = chart
    .querySelector('polyline')
    .getAttribute('points')
    .split(' ')
    .at(-1)
    .split(',');
  expect(x).toBe('0');
  expect(end.getAttribute('cx')).toBe(x);
  expect(end.getAttribute('cy')).toBe(y);
  expect(host.textContent).toContain('No attacks made');
  expect(host.textContent).toContain('could not be saved');
  const texts = tag => [...host.querySelectorAll(tag)].map(e => e.textContent);
  expect(texts('dt')).toEqual(['Your turns', 'Most land held', 'Most reinforcements']);
  expect(texts('dd')).toEqual(['0', String(journal.peakTerritories), String(journal.peakIncome)]);
});
