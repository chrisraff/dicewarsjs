// @vitest-environment jsdom
/**
 * OnlineLeaderboardScreen mount/wiring tests
 *
 * The leaderboard is the one menu screen the suite never mounted elsewhere: it
 * is eagerly imported by App.jsx (no lazy-chunk test covers it) and it fetches
 * at mount. These tests render all three branches (loading → data, error →
 * retry) against a mocked fetch, and pin the WATCH wiring: fetch the replay
 * file, show the 'Loading…' busy label while in flight, hand the parsed JSON to
 * onViewReplay.
 */
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { OnlineLeaderboardScreen } from '../../src/ui/OnlineLeaderboardScreen.jsx';

import recording from '../fixtures/replays/leaderboard-replay-v1.json';
import { accessibleName, spokenWords, visibleText } from '../helpers/labelInName.js';

const FIXTURE = {
  updatedAt: '2026-07-01T00:00:00Z',
  tournamentCount: 3,
  totalGamesPlayed: 420,
  bots: [
    {
      name: 'Conqueror',
      elo: 1210,
      wins: 30,
      gamesPlayed: 40,
      avgPlacement: 1.4,
      attackWinRate: 0.7,
    },
    {
      name: 'Lookahead',
      elo: 1050,
      wins: 10,
      gamesPlayed: 40,
      avgPlacement: 2.9,
      attackWinRate: 0.6,
    },
  ],
  replays: [
    { file: 'match-1.json', bots: ['Conqueror', 'Lookahead'], turns: 42, winner: 'Conqueror' },
  ],
};

let container;

afterEach(() => {
  if (container) {
    render(null, container);
    container.remove();
    container = null;
  }
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function mount(props = {}) {
  container = document.createElement('div');
  document.body.appendChild(container);
  act(() => {
    render(h(OnlineLeaderboardScreen, { onViewReplay: vi.fn(), ...props }), container);
  });
  return container;
}

/** The match's Watch button is named by its visible word first (WCAG 2.5.3, #253). */
function expectWatchLabelInName(word) {
  const control = button(word);
  expect(spokenWords(visibleText(control))).toBe(spokenWords(word));
  expect(accessibleName(control)).toBe(`${word} match 1`);
}

const okJson = payload => Promise.resolve({ ok: true, json: () => Promise.resolve(payload) });

const button = label =>
  [...container.querySelectorAll('button')].find(b => b.textContent.trim() === label);

describe('OnlineLeaderboardScreen', () => {
  it('shows the loading state, then renders rankings and notable matches', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => okJson(FIXTURE))
    );
    mount();
    // Synchronously after mount the fetch is still pending → loading branch.
    expect(container.textContent).toContain('Loading');

    await vi.waitFor(() => expect(container.textContent).toContain('3 tournaments'));
    expect(fetch).toHaveBeenCalledWith('data/leaderboard.json', {
      signal: expect.any(AbortSignal),
    });
    // Stats line, ranking table, and the replay list all made it to the DOM.
    expect(container.textContent).toContain('420 games');
    expect(container.textContent).toContain('Conqueror');
    expect(container.textContent).toContain('42 turns');
    expect(button('Watch')).toBeTruthy();
    // FIXTURE deliberately has no `flagged` field (the pre-#137 published shape): the
    // screen must treat that as "no exclusions", not crash or render a stray note.
    expect(container.textContent).not.toContain('Excluded this run');
  });

  it('renders no note when the new-format flagged field is present but empty', async () => {
    // The shape every clean run publishes from now on. Guards the `flagged.length > 0`
    // gate: a truthy-check "simplification" would render a dangling "Excluded this run
    // as broken:" lead-in on every clean day, since [] is truthy.
    vi.stubGlobal(
      'fetch',
      vi.fn(() => okJson({ ...FIXTURE, flagged: [] }))
    );
    mount();

    await vi.waitFor(() => expect(container.textContent).toContain('Conqueror'));
    expect(container.textContent).not.toContain('Excluded this run');
  });

  it('surfaces flagged (excluded) bots from leaderboard.json in a note (#137)', async () => {
    // The flagged bot is NOT in `bots` — buildLeaderboard excludes it — so only this
    // note distinguishes "excluded because broken" from "didn't compete".
    const withFlagged = {
      ...FIXTURE,
      flagged: [{ name: 'Broken', errors: 30, invalidMoves: 0, maxMovesHit: 0, errorFraction: 1 }],
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(() => okJson(withFlagged))
    );
    mount();

    await vi.waitFor(() => expect(container.textContent).toContain('Excluded this run'));
    // Visible text, not just a threaded prop: name + the same failure-mode wording the
    // in-app badge uses (flagBadgeText).
    expect(container.textContent).toContain('Broken');
    expect(container.textContent).toContain('30 error turns');
    // Use the same theme-aware flag as the in-table badge.
    expect(container.querySelector('.lb-flag').textContent).toContain('Broken');
  });

  it('still shows the exclusion note when every bot was flagged (empty rankings)', async () => {
    const allFlagged = {
      ...FIXTURE,
      bots: [],
      replays: [],
      flagged: [{ name: 'Broken', errors: 0, invalidMoves: 12, maxMovesHit: 0, errorFraction: 1 }],
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(() => okJson(allFlagged))
    );
    mount();

    await vi.waitFor(() => expect(container.textContent).toContain('Excluded this run'));
    expect(container.textContent).toContain('Broken');
    expect(container.textContent).toContain('12 invalid moves');
    // The empty-rankings message and the note coexist: no one ranked *and* the run
    // excluded someone are both true, and both should be said. But tournaments HAVE
    // run (tournamentCount > 0), so the copy must not claim "first run" (#175).
    expect(container.textContent).toContain('No ranked bots this run');
    expect(container.textContent).not.toContain('first run');
  });

  it('keeps the first-run copy when no tournament has ever run', async () => {
    // The pre-first-run placeholder shape (run-online-tournament.mjs seeds
    // tournamentCount: 0) — the one case where "check back after the first run" is true.
    const neverRan = {
      updatedAt: null,
      tournamentCount: 0,
      totalGamesPlayed: 0,
      bots: [],
      replays: [],
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(() => okJson(neverRan))
    );
    mount();

    await vi.waitFor(() => expect(container.textContent).toContain('No tournament results yet'));
    expect(container.textContent).toContain('first run');
    expect(container.textContent).not.toContain('No ranked bots');
  });

  it('WATCH fetches the replay, shows a busy label in flight, and hands the JSON to onViewReplay', async () => {
    const replay = recording;
    let resolveReplay;
    const replayResponse = new Promise(res => {
      resolveReplay = res;
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(url => (url === 'data/leaderboard.json' ? okJson(FIXTURE) : replayResponse))
    );
    const onViewReplay = vi.fn();
    mount({ onViewReplay });
    await vi.waitFor(() => expect(button('Watch')).toBeTruthy());

    act(() => button('Watch').click());
    // Replay fetch still pending: the button goes busy and disabled.
    await vi.waitFor(() => expect(button('Loading…')).toBeTruthy());
    expect(button('Loading…').disabled).toBe(true);
    // WCAG 2.5.3 (#253): the name starts with the visible word, busy or not.
    expectWatchLabelInName('Loading…');
    expect(fetch).toHaveBeenCalledWith('data/replays/match-1.json', {
      signal: expect.any(AbortSignal),
    });
    expect(onViewReplay).not.toHaveBeenCalled();

    resolveReplay({ ok: true, json: () => Promise.resolve(replay) });
    await vi.waitFor(() =>
      expect(onViewReplay).toHaveBeenCalledWith(replay, expect.any(HTMLButtonElement))
    );
    await vi.waitFor(() => expect(button('Watch')).toBeTruthy()); // busy label cleared
    expectWatchLabelInName('Watch');
  });

  it('renders the error branch on a failed fetch, and RETRY refetches into the data branch', async () => {
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(() => Promise.resolve({ ok: false, status: 503 }))
      .mockImplementation(() => okJson(FIXTURE));
    vi.stubGlobal('fetch', fetchMock);
    mount();

    await vi.waitFor(() =>
      expect(container.textContent).toContain('Could not load leaderboard: HTTP 503')
    );

    act(() => button('Retry').click());
    await vi.waitFor(() => expect(container.textContent).toContain('Conqueror'));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('prevents a late replay response from navigating away from the new screen', async () => {
    let finish;
    const pending = new Promise(resolve => {
      finish = resolve;
    });
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(await okJson(FIXTURE))
      .mockReturnValue(pending);
    vi.stubGlobal('fetch', fetcher);
    const onViewReplay = vi.fn();
    mount({ onViewReplay });
    await vi.waitFor(() => expect(button('Watch')).toBeTruthy());
    act(() => button('Watch').click());
    const signal = fetcher.mock.calls[1][1].signal;
    act(() => render(null, container));
    expect(signal.aborted).toBe(true);
    await act(async () => {
      finish(await okJson({ version: 1 }));
    });
    expect(onViewReplay).not.toHaveBeenCalled();
  });

  it('keeps the standings available when a replay fails and permits a retry', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(await okJson(FIXTURE))
        .mockResolvedValueOnce({ ok: false, status: 404 })
        .mockResolvedValueOnce(await okJson({ version: 1 }))
        .mockResolvedValueOnce(await okJson(recording))
    );
    const onViewReplay = vi.fn();
    mount({ onViewReplay });
    await vi.waitFor(() => expect(button('Watch')).toBeTruthy());
    act(() => button('Watch').click());
    await vi.waitFor(() =>
      expect(container.querySelector('[role="alert"]').textContent).toContain('HTTP 404')
    );
    expect(container.querySelector('table')).toBeTruthy();
    act(() => button('Watch').click());
    await vi.waitFor(() =>
      expect(container.querySelector('[role="alert"]').textContent).toContain(
        'Invalid or unsupported'
      )
    );
    expect(onViewReplay).not.toHaveBeenCalled();
    expect(container.querySelector('table')).toBeTruthy();
    act(() => button('Watch').click());
    await vi.waitFor(() =>
      expect(onViewReplay).toHaveBeenCalledWith(recording, expect.any(HTMLButtonElement))
    );
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it('logs a failed replay load with its error', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(await okJson(FIXTURE))
        .mockResolvedValueOnce({ ok: false, status: 404 })
    );
    mount();
    await vi.waitFor(() => expect(button('Watch')).toBeTruthy());
    act(() => button('Watch').click());
    await vi.waitFor(() => expect(container.querySelector('[role="alert"]')).toBeTruthy());
    expect(warn).toHaveBeenCalledWith(
      '[Leaderboard] Could not load replay:',
      expect.objectContaining({ message: 'HTTP 404' })
    );
  });

  it('lets a navigation failure propagate instead of reporting it as a load failure', async () => {
    // The rejection escapes the click handler, as an uncaught error would. A
    // listener of our own tells Vitest it is handled.
    const rejections = [];
    const onRejection = err => rejections.push(err);
    process.on('unhandledRejection', onRejection);
    try {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      vi.stubGlobal(
        'fetch',
        vi
          .fn()
          .mockResolvedValueOnce(await okJson(FIXTURE))
          .mockResolvedValueOnce(await okJson(recording))
      );
      const failure = new Error('Navigation failed');
      const onViewReplay = vi.fn(() => {
        throw failure;
      });
      mount({ onViewReplay });
      await vi.waitFor(() => expect(button('Watch')).toBeTruthy());
      act(() => button('Watch').click());
      await vi.waitFor(() => expect(rejections).toEqual([failure]));
      expect(onViewReplay).toHaveBeenCalledOnce();
      expect(container.querySelector('[role="alert"]')).toBeNull();
      expect(warn).not.toHaveBeenCalled();
      // The busy state still clears, so the player can try again.
      await vi.waitFor(() => expect(button('Watch').disabled).toBe(false));
    } finally {
      process.off('unhandledRejection', onRejection);
    }
  });
});
