// @vitest-environment jsdom
/**
 * A bot hub stays mounted, hidden, behind the replay it opened (App.jsx BotHub).
 *
 * BotCompetition.test.js proves "View last replay" reports its button, and the
 * controller suite proves goToReplay/goBackFromReplay round-trip the store.
 * Neither mounts a hub, opens a replay and comes back, so this drives that trip
 * through App with the real controller. The hub has to be the same mounted
 * tree on both sides: a remount resets the finished run, the column sort and
 * any open match details. While watching, only the viewer may mount Settings.
 * Back has to return focus to the control that opened the replay and restore
 * the page's scroll offset.
 */
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { App } from '../../src/ui/App.jsx';
import { createGameStore } from '../../src/store/GameStore.js';
import { createGameController } from '../../src/controller/GameController.js';

import recording from '../fixtures/replays/leaderboard-replay-v1.json';

const ARENA_REPLAY = {
  version: 2,
  config: {
    seed: 7,
    playerCount: 2,
    mapWidth: 28,
    mapHeight: 32,
    maxAreas: 32,
    dicePerArea: 3,
    handicap: null,
  },
  actions: [],
  metadata: {
    bots: ['Conqueror', 'Blitz'],
    winner: 0,
    turnCount: 12,
    timestamp: '2026-12-01T00:00:00.000Z',
  },
};

const STANDINGS = {
  bots: [
    { name: 'Conqueror', wins: 3, gamesPlayed: 5, elo: 1210 },
    { name: 'Blitz', wins: 2, gamesPlayed: 5, elo: 1190 },
  ],
  flagged: [],
  totalGames: 5,
  failedGames: 0,
  replay: ARENA_REPLAY,
};

const LEADERBOARD = {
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
  ],
  replays: [
    { file: 'match-1.json', bots: ['Conqueror', 'Lookahead'], turns: 42, winner: 'Conqueror' },
  ],
};

let container, store, controller, workers;

const okJson = payload => Promise.resolve({ ok: true, json: () => Promise.resolve(payload) });
// A button's accessible name: its aria-label, else its text (icons are aria-hidden SVGs).
const button = name =>
  [...container.querySelectorAll('button')].find(
    b => (b.getAttribute('aria-label') ?? b.textContent.trim()) === name
  );
const hubPage = () => container.querySelector('main[aria-labelledby="hub-title"]');
const viewer = () => container.querySelector('main[aria-labelledby="replay-title"]');
const settingsTriggers = () => document.querySelectorAll('button[aria-label="Settings"]');
const rows = () => [...hubPage().querySelectorAll('tbody tr')].map(row => row.textContent);

function mountAt(screen) {
  store = createGameStore();
  store.setState({ screen });
  // The replay viewer draws each frame through the controller onto this canvas.
  controller = createGameController(store, { drawMap: vi.fn(), update: vi.fn() });
  container = document.createElement('div');
  document.body.appendChild(container);
  act(() => {
    render(h(App, { store, controller, preferencesManager: { set: vi.fn() } }), container);
  });
}

beforeEach(() => {
  workers = [];
  vi.stubGlobal(
    'Worker',
    class {
      postMessage = vi.fn();
      terminate = vi.fn();
      constructor() {
        workers.push(this);
      }
    }
  );
});

afterEach(() => {
  if (container) {
    act(() => render(null, container));
    container.remove();
    container = null;
  }
  vi.unstubAllGlobals();
});

describe.each([
  ['arena', 'Arena', 'Run arena'],
  ['tournament', 'Tournament', 'Start tournament'],
])('the %s hub behind its replay', (screen, title, launch) => {
  it('keeps the finished run, sort and Settings ownership, then restores focus and scroll', async () => {
    mountAt(screen);
    await vi.waitFor(() => expect(container.querySelector('#hub-title')?.textContent).toBe(title), {
      timeout: 3000,
    });

    act(() => button(launch).click());
    expect(workers).toHaveLength(1);
    const [worker] = workers;
    act(() => worker.onmessage({ data: { result: STANDINGS } }));
    expect(worker.terminate).toHaveBeenCalledTimes(1);

    // Sort by name, so the order on the way back is state the table holds, not its default.
    act(() => button('Bot').click());
    const sorted = rows();
    expect(sorted).toHaveLength(2);
    expect(sorted[0]).toContain('Blitz');

    const page = hubPage();
    const view = button('View last replay');
    page.scrollTop = 120;
    act(() => view.click());

    const { screen: current, replayOrigin, currentReplay } = store.getState();
    expect(current).toBe('replay');
    expect(replayOrigin).toBe(screen);
    expect(currentReplay).toEqual({
      ...ARENA_REPLAY,
      metadata: { ...ARENA_REPLAY.metadata, competition: true },
    });
    expect(ARENA_REPLAY.metadata).not.toHaveProperty('competition');
    expect(viewer()).toBeTruthy();

    // Hidden, not torn down: the same page, with the finished run still on it.
    expect(hubPage()).toBe(page);
    expect(page.closest('[hidden]')).not.toBeNull();
    expect(rows()).toEqual(sorted);
    // Only the screen that owns the canvas mounts Settings.
    expect(settingsTriggers()).toHaveLength(1);
    expect(viewer().contains(settingsTriggers()[0])).toBe(true);
    // Opening the replay is not leaving the hub, so the worker is not stopped again.
    expect(worker.terminate).toHaveBeenCalledTimes(1);
    // The viewer takes focus, so Back has to bring it home.
    expect(viewer().contains(document.activeElement)).toBe(true);

    // WebKit can reset a scroll container's offset while it is hidden.
    page.scrollTop = 0;
    act(() => button('Back').click());

    expect(store.getState()).toMatchObject({
      screen,
      currentReplay: null,
      replayOrigin: null,
    });
    expect(viewer()).toBeNull();
    expect(hubPage()).toBe(page);
    expect(page.closest('[hidden]')).toBeNull();
    expect(rows()).toEqual(sorted);
    const sortedBy = hubPage().querySelector('th[aria-sort]');
    expect(sortedBy.textContent).toContain('Bot');
    expect(sortedBy.getAttribute('aria-sort')).toBe('ascending');
    expect(button('View last replay')).toBe(view);
    expect(document.activeElement).toBe(view);
    expect(page.scrollTop).toBe(120);
    expect(settingsTriggers()).toHaveLength(1);
    expect(workers).toHaveLength(1);
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });
});

it('keeps an expanded notable match open behind its replay and refocuses its Watch button', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(url => okJson(url === 'data/leaderboard.json' ? LEADERBOARD : recording))
  );
  mountAt('onlineLeaderboard');
  await vi.waitFor(() => expect(button('Watch match 1')).toBeTruthy());

  const page = hubPage();
  const details = page.querySelector('details');
  details.open = true;
  page.scrollTop = 80;
  const watch = button('Watch match 1');

  act(() => watch.click());
  // The recording is fetched and verified before the screen changes.
  await act(() => vi.waitFor(() => expect(store.getState().screen).toBe('replay')));

  expect(store.getState().replayOrigin).toBe('onlineLeaderboard');
  expect(store.getState().currentReplay.metadata).toMatchObject({
    bots: recording.metadata.bots,
    competition: true,
  });
  expect(viewer()).toBeTruthy();
  expect(hubPage()).toBe(page);
  expect(page.closest('[hidden]')).not.toBeNull();
  expect(details.isConnected).toBe(true);
  expect(details.open).toBe(true);
  expect(settingsTriggers()).toHaveLength(1);
  expect(viewer().contains(settingsTriggers()[0])).toBe(true);
  expect(viewer().contains(document.activeElement)).toBe(true);

  page.scrollTop = 0;
  act(() => button('Back').click());

  expect(store.getState().screen).toBe('onlineLeaderboard');
  expect(viewer()).toBeNull();
  expect(hubPage()).toBe(page);
  expect(page.closest('[hidden]')).toBeNull();
  expect(page.querySelector('details')).toBe(details);
  expect(details.open).toBe(true);
  expect(button('Watch match 1')).toBe(watch);
  expect(document.activeElement).toBe(watch);
  expect(page.scrollTop).toBe(80);
  expect(settingsTriggers()).toHaveLength(1);
  // The leaderboard was fetched once, so the hub never remounted.
  expect(fetch.mock.calls.filter(([url]) => url === 'data/leaderboard.json')).toHaveLength(1);
});
