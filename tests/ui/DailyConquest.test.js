// @vitest-environment jsdom
/**
 * Daily Conquest — the UI half (v2).
 *
 * The card on the title screen, the panel over the board, the report on the
 * game-over screen and the daily's own map preview. The rules being pinned here
 * are the product decisions, not the pixels:
 *
 * - one scored attempt per UTC date. The dialog offers Play daily first
 *   and Practice once the result is saved.
 * - the leaderboard snippet is a nicety, so a failed fetch shows nothing at all
 *   rather than an error on the landing page;
 * - only a real storage failure gets copy of its own;
 * - the supply panel publishes the band the board has to leave it.
 *
 * The tests mock dailyRecords and dailyLeaderboard to check how the UI
 * handles their answers. The underlying behavior — the
 * streak arithmetic, the storage failure semantics, the HTTP client — is
 * covered by tests/store and tests/game.
 */

import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { mockDialogs } from '../helpers/dialog.js';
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

/** The v2 record shape (see the contract): an official result plus its extras. */
const officialRecord = (official, { streak = 1, available = true } = {}) => ({
  record: { official: { attacks: 20, captures: 15, submission: null, ...official }, practice: 0 },
  available,
  streak,
});

const NO_RECORD = { record: null, available: true, streak: 0 };

mockDialogs();

let container;
beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-09-07T23:59:00Z'));
  readDailyRecord.mockReturnValue(NO_RECORD);
  isLeaderboardEnabled.mockReturnValue(false);
  container = document.createElement('div');
  document.body.appendChild(container);
});
afterEach(() => {
  act(() => render(null, container));
  container.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const mount = (component, props) => act(() => render(h(component, props), container));
const tile = () => container.querySelector('button[aria-labelledby="dw-daily-title"]');
const dialog = () => container.querySelector('dialog[open][aria-label="Daily Conquest"]');
const startButton = () => dialog().querySelector('.home-primary');
const openDaily = (onStart = vi.fn()) => {
  mount(DailyChallengeCard, { onStart });
  act(() => tile().click());
};

/* The fetch chain is a few microtasks deep (a Promise.resolve hop, the mocked
   fetch, the setState); drain them all before asserting. */
const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
  });
};

describe('DailyChallengeCard — the one scored attempt', () => {
  it('opens the board details first and starts the game only on Play daily', () => {
    const onStart = vi.fn();
    mount(DailyChallengeCard, { onStart });

    expect(tile().getAttribute('aria-haspopup')).toBe('dialog');
    const subtitle = document.getElementById(tile().getAttribute('aria-describedby'));
    expect(subtitle.textContent).toBe('One map for everyone');
    expect(dialog()).toBeNull();

    act(() => tile().click());

    expect(onStart).not.toHaveBeenCalled();
    expect(dialog().querySelector('time').getAttribute('datetime')).toBe('2026-09-07');
    expect(dialog().textContent).toContain('New board at 00:00 UTC');
    expect(dialog().textContent).toContain('4 players · Small · Standard · Fair dice');
    expect(dialog().textContent).toContain('same board and the same dice');
    expect(startButton().textContent).toBe('Play daily');

    act(() => startButton().click());
    expect(onStart).toHaveBeenCalledExactlyOnceWith('2026-09-07');
    expect(dialog()).toBeNull();
  });

  it('can be dismissed and reopened without starting a game', () => {
    const onStart = vi.fn();
    openDaily(onStart);
    act(() => dialog().querySelector('[aria-label="Close Daily Conquest"]').click());
    expect(dialog()).toBeNull();

    act(() => tile().click());
    expect(startButton().textContent).toBe('Play daily');
    act(() => dialog().dispatchEvent(new Event('cancel', { cancelable: true })));
    expect(dialog()).toBeNull();
    expect(onStart).not.toHaveBeenCalled();
  });

  it('shows the scoring rule before starting, including on a touch screen', () => {
    openDaily();

    expect(dialog().textContent).toContain('Win in as few turns as you can');
    expect(dialog().textContent).toContain('Your first finished run is the scored one');
    expect(dialog().textContent).toContain('Practice runs don’t count.');
    expect(startButton().getAttribute('title')).toBeNull();
    expect(startButton().textContent).not.toContain('↗');
  });

  it('reports a win on the tile and offers practice on the same board', () => {
    const onStart = vi.fn();
    readDailyRecord.mockReturnValue(officialRecord({ won: true, turns: 9 }, { streak: 3 }));
    openDaily(onStart);

    expect(container.querySelector('#dw-daily-subtitle').textContent).toBe(
      'Won in 9 turns · Practice'
    );
    expect(dialog().textContent).toContain('Today: won in 9 turns');
    expect(dialog().textContent).toContain('Streak: 3 days');
    expect(dialog().textContent).toContain('Practice runs don’t count.');
    expect(startButton().textContent).toBe('Practice');

    act(() => startButton().click());
    expect(onStart).toHaveBeenCalledExactlyOnceWith('2026-09-07');
  });

  it('keeps an active streak visible before today’s game', () => {
    readDailyRecord.mockReturnValue({ ...NO_RECORD, streak: 4 });
    openDaily();

    expect(dialog().textContent).toContain('Streak: 4 days');
    expect(startButton().textContent).toBe('Play daily');
  });

  it('offers practice after a draw', () => {
    readDailyRecord.mockReturnValue(officialRecord({ won: false, drew: true, turns: 60 }));
    openDaily();

    expect(container.querySelector('#dw-daily-subtitle').textContent).toBe('Draw · Practice');
    expect(dialog().textContent).toContain('Today: a draw after 60 turns');
    expect(startButton().textContent).toBe('Practice');
  });

  it('reports an elimination, and leaves the streak line out below two days', () => {
    readDailyRecord.mockReturnValue(officialRecord({ won: false, turns: 15 }, { streak: 1 }));
    openDaily();

    expect(container.querySelector('#dw-daily-subtitle').textContent).toBe('Eliminated · Practice');
    expect(dialog().textContent).toContain('Today: eliminated after 15 turns');
    expect(container.textContent).not.toContain('Streak:');
  });

  it('names the posting when the result went to the leaderboard', () => {
    readDailyRecord.mockReturnValue(
      officialRecord({ won: true, turns: 9, submission: { name: 'ACE', rank: 4 } })
    );
    openDaily();

    expect(container.textContent).toContain('Posted as ACE · #4');
  });

  /*
   * Storage failing is the one thing that changes what the card can promise, so
   * it is the one thing that gets copy. Playing still works.
   */
  it('says so when the browser refuses storage, and still starts the game', () => {
    readDailyRecord.mockReturnValue({ record: null, available: false, streak: 0 });
    const onStart = vi.fn();
    openDaily(onStart);

    expect(container.textContent).toContain('Personal results can’t be saved in this browser.');
    act(() => startButton().click());
    expect(onStart).toHaveBeenCalledOnce();
  });
});

describe('DailyChallengeCard — the leaderboard snippet', () => {
  const page = {
    date: '2026-09-07',
    entries: [
      { rank: 1, name: 'ACE', turns: 7 },
      { rank: 2, name: 'BEE', turns: 8 },
      { rank: 3, name: 'CEE', turns: 9 },
      { rank: 4, name: 'DEE', turns: 10 },
    ],
    totals: { finished: 12, won: 5 },
  };

  it('shows the top three and the day’s totals when a leaderboard is configured', async () => {
    isLeaderboardEnabled.mockReturnValue(true);
    fetchDailyLeaderboard.mockResolvedValue(page);
    openDaily();
    await flush();

    expect(fetchDailyLeaderboard).toHaveBeenCalledWith('2026-09-07');
    expect(container.textContent).toContain('ACE');
    expect(container.textContent).toContain('7 turns');
    expect(container.textContent).not.toContain('DEE');
    expect(container.textContent).toContain('12 finished today · 5 won');
  });

  /* A list of three names read out as a list needs to say what list it is. */
  it('names the snippet for a screen reader', async () => {
    isLeaderboardEnabled.mockReturnValue(true);
    fetchDailyLeaderboard.mockResolvedValue(page);
    openDaily();
    await flush();

    expect(container.querySelector('ol').getAttribute('aria-label')).toBe('Today\u2019s top three');
  });

  /*
   * A landing page must not put a network problem in front of someone who came
   * to press a button — no spinner, no error text. What it must not do EITHER
   * is jump: the slot is reserved from the first paint, so the snippet arrives
   * into space that was already there without moving the action.
   */
  it('shows nothing at all when the fetch fails, and says why in the console', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    isLeaderboardEnabled.mockReturnValue(true);
    const failure = Object.assign(new Error('offline'), { code: 'network' });
    fetchDailyLeaderboard.mockRejectedValue(failure);
    openDaily();
    await flush();

    expect(container.querySelector('.dw-daily-board').textContent).toBe('');
    expect(container.textContent).not.toContain('offline');
    expect(container.textContent).not.toContain('finished today');
    // ...and the card still does its actual job.
    expect(startButton().textContent).toContain('Play daily');
    /*
     * Silent to the player, not to us: a misconfigured origin or an unmigrated
     * database otherwise looks exactly like "nobody has finished today".
     */
    expect(warn).toHaveBeenCalledWith('[Daily Conquest] leaderboard unavailable:', failure);
  });

  /* `disabled` is not a fault — it is a build with no leaderboard configured. */
  it('stays quiet when the client reports the feature is off', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    isLeaderboardEnabled.mockReturnValue(true);
    fetchDailyLeaderboard.mockRejectedValue(Object.assign(new Error('off'), { code: 'disabled' }));
    openDaily();
    await flush();

    expect(warn).not.toHaveBeenCalled();
  });

  /* Once per mount: the card lives on the landing page for as long as the tab
     is open, and a re-fetch a day later must not start a console log. */
  it('warns once, not on every re-fetch', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    isLeaderboardEnabled.mockReturnValue(true);
    fetchDailyLeaderboard.mockRejectedValue(Object.assign(new Error('down'), { code: 'network' }));
    openDaily();
    await flush();
    expect(warn).toHaveBeenCalledTimes(1);

    vi.setSystemTime(new Date('2026-09-08T00:01:00Z'));
    act(() => vi.advanceTimersByTime(60000));
    await flush();

    expect(fetchDailyLeaderboard).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  /*
   * The list is the top three WINS, so a board that plenty of people have
   * finished and nobody has won yet has no entries at all. Hanging the totals
   * off the list made that render identically to the failed fetch above — the
   * one thing this slot must not do, since a fetch that never landed is exactly
   * what the silence is reserved for. A page that arrived always says something.
   */
  it('still gives the day’s totals when nobody has won yet', async () => {
    isLeaderboardEnabled.mockReturnValue(true);
    fetchDailyLeaderboard.mockResolvedValue({
      date: '2026-09-07',
      entries: [],
      totals: { finished: 4, won: 0 },
    });
    openDaily();
    await flush();

    expect(container.textContent).toContain('4 finished today · 0 won');
    expect(container.querySelector('ol')).toBeNull();
  });

  /* ...and an untouched board says so in words, rather than "0 finished today". */
  it('says nobody has finished yet on an empty board', async () => {
    isLeaderboardEnabled.mockReturnValue(true);
    fetchDailyLeaderboard.mockResolvedValue({
      date: '2026-09-07',
      entries: [],
      totals: { finished: 0, won: 0 },
    });
    openDaily();
    await flush();

    expect(container.querySelector('.dw-daily-board').textContent).toBe(
      'Nobody has finished today yet.'
    );
    expect(container.textContent).not.toContain('0 finished today');
  });

  it('shows nothing while the fetch is still in flight', () => {
    isLeaderboardEnabled.mockReturnValue(true);
    fetchDailyLeaderboard.mockReturnValue(new Promise(() => {}));
    openDaily();

    expect(container.querySelector('.dw-daily-board').textContent).toBe('');
  });

  it('ignores an old leaderboard response arriving after the board rolls over', async () => {
    let finishYesterday;
    const yesterday = new Promise(resolve => {
      finishYesterday = resolve;
    });
    isLeaderboardEnabled.mockReturnValue(true);
    fetchDailyLeaderboard.mockReturnValueOnce(yesterday).mockResolvedValueOnce({
      date: '2026-09-08',
      entries: [],
      totals: { finished: 0, won: 0 },
    });
    openDaily();
    await flush();

    act(() => vi.advanceTimersByTime(60000));
    await flush();
    expect(fetchDailyLeaderboard).toHaveBeenLastCalledWith('2026-09-08');
    expect(dialog().textContent).toContain('Nobody has finished today yet.');

    finishYesterday(page);
    await flush();

    expect(dialog().textContent).toContain('Nobody has finished today yet.');
    expect(dialog().textContent).not.toContain('ACE');
  });

  it('asks for nothing when no leaderboard is configured', async () => {
    openDaily();
    await flush();
    expect(fetchDailyLeaderboard).not.toHaveBeenCalled();
  });
});

describe('DailyChallengeCard — staying current', () => {
  it('rolls over to the new board at UTC midnight while the tab sleeps', () => {
    readDailyRecord.mockReturnValue(officialRecord({ won: true, turns: 9 }));
    const onStart = vi.fn();
    openDaily(onStart);
    expect(container.textContent).toContain('Today: won in 9 turns');

    readDailyRecord.mockReturnValue(NO_RECORD);
    vi.setSystemTime(new Date('2026-09-08T00:01:00Z'));
    act(() => vi.advanceTimersByTime(60000));

    expect(container.textContent).not.toContain('Today: won');
    expect(startButton().textContent).toContain('Play daily');
    act(() => startButton().click());
    expect(onStart).toHaveBeenCalledWith('2026-09-08');
  });

  /*
   * The timer runs every minute for as long as the title screen is up, so all
   * but one tick a day has to cost a string comparison — no storage read, no
   * setState, no re-render of a card nobody is looking at.
   */
  it('costs nothing on a tick that is still the same day', () => {
    // Mid-day, so five minutes of ticks stay on the same board (the fake clock
    // advances with the timers, and the fixture's default is 23:59 UTC).
    vi.setSystemTime(new Date('2026-09-07T12:00:00Z'));
    mount(DailyChallengeCard, { onStart: vi.fn() });
    readDailyRecord.mockClear();

    act(() => vi.advanceTimersByTime(60000 * 5));

    expect(readDailyRecord).not.toHaveBeenCalled();
  });

  /*
   * The label and the record only refresh on the 60s tick, but the click reads
   * the clock live — so between 00:00 UTC and the next tick a stale card could
   * say PRACTICE while starting a fresh, SCORED board. The click has to notice.
   */
  it('starts today’s board, not yesterday’s, when the clock rolled over mid-visit', () => {
    readDailyRecord.mockReturnValue(officialRecord({ won: true, turns: 9 }));
    const onStart = vi.fn();
    openDaily(onStart);
    expect(startButton().textContent).toContain('Practice');

    // Midnight passes with no tick: the timer fires once a minute.
    readDailyRecord.mockReturnValue(NO_RECORD);
    vi.setSystemTime(new Date('2026-09-08T00:00:20Z'));

    act(() => startButton().click());

    expect(onStart).toHaveBeenCalledWith('2026-09-08');
    expect(container.querySelector('#dw-daily-subtitle').textContent).toBe('One map for everyone');
    act(() => tile().click());
    expect(startButton().textContent).toContain('Play daily');
    expect(container.textContent).not.toContain('Today: won');
  });

  it('refreshes yesterday’s result on opening before the first timer tick', () => {
    readDailyRecord.mockReturnValue(officialRecord({ won: true, turns: 1 }));
    mount(DailyChallengeCard, { onStart: vi.fn() });
    expect(container.querySelector('#dw-daily-subtitle').textContent).toBe(
      'Won in 1 turn · Practice'
    );

    readDailyRecord.mockReturnValue(NO_RECORD);
    vi.setSystemTime(new Date('2026-09-08T00:00:20Z'));
    act(() => tile().click());

    expect(dialog().querySelector('time').getAttribute('datetime')).toBe('2026-09-08');
    expect(startButton().textContent).toBe('Play daily');
    expect(dialog().textContent).not.toContain('Today: won');
  });

  /* Another tab finishing today's run has to reach this one. */
  it('re-reads the record on a storage event for its own key', () => {
    openDaily();
    expect(startButton().textContent).toContain('Play daily');

    readDailyRecord.mockReturnValue(officialRecord({ won: false, turns: 12 }));
    act(() => window.dispatchEvent(new StorageEvent('storage', { key: DAILY_STORAGE_KEY })));

    expect(container.textContent).toContain('Today: eliminated after 12 turns');
    expect(startButton().textContent).toContain('Practice');
  });

  /*
   * ...but 'storage' fires for every key another tab writes on this origin, and
   * the card only cares about one of them. A write to the remembered
   * leaderboard name or the preferences would otherwise cost a storage read and
   * a re-render of a record that cannot have changed.
   */
  it('ignores a cross-tab write to somebody else’s key', () => {
    openDaily();
    const reads = readDailyRecord.mock.calls.length;

    readDailyRecord.mockReturnValue(officialRecord({ won: false, turns: 12 }));
    act(() => window.dispatchEvent(new StorageEvent('storage', { key: 'dicewars_daily_name' })));

    expect(readDailyRecord).toHaveBeenCalledTimes(reads);
    expect(startButton().textContent).toContain('Play daily');
  });

  /* A `key` of null is a clear() of the whole origin — that one does concern us. */
  it('re-reads when another tab clears the origin', () => {
    openDaily();

    readDailyRecord.mockReturnValue(officialRecord({ won: false, turns: 12 }));
    act(() => window.dispatchEvent(new StorageEvent('storage', { key: null })));

    expect(container.textContent).toContain('Today: eliminated after 12 turns');
  });

  it('re-reads the record when the tab is focused again', () => {
    openDaily();
    readDailyRecord.mockReturnValue(officialRecord({ won: true, turns: 4 }));

    act(() => window.dispatchEvent(new Event('focus')));

    expect(container.textContent).toContain('Today: won in 4 turns');
  });
});

describe('DailyChallengeCard — heading hierarchy', () => {
  // The heading names the section and its button below the screen's own h1.
  it('is a second-level heading under the screen’s own h1, and labels the card', () => {
    mount(DailyChallengeCard, { onStart: vi.fn() });
    const section = container.querySelector('section');
    const heading = container.querySelector('h2');

    expect(heading.textContent).toBe('Daily Conquest');
    expect(tile().getAttribute('aria-labelledby')).toBe(heading.id);
    expect(container.querySelector('h1')).toBeNull();
    expect(section.getAttribute('aria-label')).toBeNull();
    expect(section.getAttribute('aria-labelledby')).toBe(heading.id);
  });
});

describe('MapPreview — the daily board', () => {
  const preview = daily => {
    const store = createGameStore({
      dailyChallenge: daily,
      config: { playerCount: 8, mapSize: 'large', difficulty: 'hard' },
    });
    mount(MapPreview, { store, onAccept: vi.fn(), onBack: vi.fn(), onReject: vi.fn() });
  };

  it('describes its own board and offers no reroll', () => {
    preview(createDailyChallenge('2026-09-07'));
    expect(container.textContent).toContain('4 players · small map · standard');
    expect(container.querySelector('h1').textContent).toBe('Daily Conquest');
    expect(container.textContent).toContain('Sep 7');
    expect(container.querySelector('.preview-new')).toBeNull();
    expect(container.querySelector('.dw-preview-actions').textContent).toBe('Play');
    expect(container.textContent).not.toContain('hard');
    expect(container.textContent).not.toContain('Practice run');
  });

  /* The board looks identical either way, so this is the last chance to say it. */
  it('says a practice run is not scored', () => {
    preview({ ...createDailyChallenge('2026-09-07'), practice: true });
    expect(container.textContent).toContain('Practice run · not scored');
  });
});

describe('Daily game HUD', () => {
  // A practice restart skips the map preview. Its date and practice status
  // must stay visible in the game, including during AI turns.
  it.each([true, false])('shows the correct daily label with practice=%s', practice => {
    const game = createGame({ seed: 17, playerCount: 4 });
    const dailyChallenge = { ...createDailyChallenge('2026-09-07'), practice };
    const store = createGameStore({ screen: 'playing', gameState: game, dailyChallenge });
    mount(GameHUD, { store, controller: {} });
    const expected = practice ? 'Daily · Sep 7 · Practice' : 'Daily · Sep 7';
    expect(container.querySelector('.tt-daily').textContent).toBe(expected);
    act(() => store.setState({ gameState: { ...game, turnNumber: 6, currentPlayerIndex: 1 } }));
    expect(container.querySelector('.tt-daily').textContent).toBe(expected);
    expect(container.querySelector('.tt-round').textContent).toContain('Round 7');
  });
});

describe('MatchReport', () => {
  const finished = () => {
    const state = createGame({ seed: 17, playerCount: 4 });
    return finishMatchJournal(createMatchJournal(state, 0), {
      ...state,
      players: [{ ...state.players[0], territoryCount: 0 }],
      winner: 1,
    });
  };

  it('gives the chart a spoken equivalent and handles a match lost before any turns', () => {
    mount(MatchReport, {
      journal: finished(),
      daily: createDailyChallenge('2026-09-07'),
      dailyResult: { available: false },
    });

    const chart = container.querySelector('svg[role="img"]');
    expect(chart.getAttribute('aria-label')).toContain('finished with 0');
    expect(chart.innerHTML).not.toMatch(/NaN|Infinity/);
    expect(container.textContent).toContain('No attacks made');
    expect(container.textContent).toContain('could not be saved');
    expect(container.querySelector('dd').textContent).toBe('0');
  });

  /*
   * The samples are one per human turn now (the journal records them on your
   * own END TURN), so the chart may not be captioned as if it ran on the
   * game's clock.
   */
  it('says whose turns the chart counts, in the caption and the alternative', () => {
    mount(MatchReport, { journal: finished() });
    expect(container.querySelector('svg[role="img"]').getAttribute('aria-label')).toContain(
      'after each of your turns'
    );
    expect(container.querySelector('figcaption').textContent).toContain(
      'Land after each of your turns'
    );
  });

  it('uses the rules’ word for the reinforcement stat', () => {
    mount(MatchReport, { journal: finished() });
    expect([...container.querySelectorAll('dt')].map(e => e.textContent)).toEqual([
      'Your turns',
      'Most land held',
      'Most reinforcements',
    ]);
    expect(container.textContent).not.toContain('income');
    expect(container.textContent).not.toContain('Income');
  });

  /* `+N` is the HUD chip's stockpile. Three plain counts here, no sign. */
  it('prints the reinforcement peak as a count, not a signed number', () => {
    mount(MatchReport, { journal: finished() });
    const numbers = [...container.querySelectorAll('dd')].map(e => e.textContent);
    expect(numbers).toHaveLength(3);
    expect(numbers.some(text => text.startsWith('+'))).toBe(false);
  });
});
