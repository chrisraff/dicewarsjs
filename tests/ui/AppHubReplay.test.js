// @vitest-environment jsdom
// Only a round trip through App exercises the mounted hub's scroll, sort,
// focus and Settings ownership while its replay borrows the board.
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { App } from '../../src/ui/App.jsx';
import { createGameStore } from '../../src/store/GameStore.js';
import { createGameController } from '../../src/controller/GameController.js';
import recording from '../fixtures/replays/leaderboard-replay-v1.json';
import { click, uiHost } from './fixtures.js';
import { json, leaderboard, standings } from './hubFixtures.js';

const container = uiHost();
let store, controller;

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
  store = createGameStore({ screen });
  // The replay viewer draws each frame through the controller onto this canvas.
  controller = createGameController(store, { drawMap: vi.fn(), update: vi.fn() });
  vi.spyOn(controller, 'updateReplayBoard');
  act(() => {
    render(h(App, { store, controller, preferencesManager: { set: vi.fn() } }), container);
  });
}

function returnFromReplay(screen, page, trigger, scrollTop) {
  expect(store.getState()).toMatchObject({ screen: 'replay', replayOrigin: screen });
  expect(hubPage()).toBe(page);
  expect(page.closest('[hidden]')).not.toBeNull();
  expect(settingsTriggers()).toHaveLength(1);
  expect(viewer().contains(settingsTriggers()[0])).toBe(true);
  expect(viewer().contains(document.activeElement)).toBe(true);
  // WebKit can reset a scroll container's offset while it is hidden.
  page.scrollTop = 0;
  click(button('Back'));
  expect(store.getState()).toMatchObject({ screen, currentReplay: null, replayOrigin: null });
  expect(viewer()).toBeNull();
  expect(hubPage()).toBe(page);
  expect(page.closest('[hidden]')).toBeNull();
  expect(document.activeElement).toBe(trigger);
  expect(page.scrollTop).toBe(scrollTop);
  expect(settingsTriggers()).toHaveLength(1);
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('terminates an active arena worker and opens a fresh tournament when switching tabs', async () => {
  const worker = { postMessage: vi.fn(), terminate: vi.fn() };
  vi.stubGlobal(
    'Worker',
    vi.fn(() => worker)
  );
  mountAt('arena');
  await vi.waitFor(() => expect(button('Run arena')).toBeDefined());
  click(button('Run arena'));
  click(button('Tournament'));
  expect(worker.terminate).toHaveBeenCalledOnce();
  expect(button('Start tournament')).toBeDefined();
});

describe.each([
  ['arena', 'Arena', 'Run arena'],
  ['tournament', 'Tournament', 'Start tournament'],
])('the %s hub behind its replay', (screen, title, launch) => {
  it('keeps the finished run, sort and Settings ownership, then restores focus and scroll', async () => {
    const worker = { postMessage: vi.fn(), terminate: vi.fn() };
    vi.stubGlobal(
      'Worker',
      vi.fn(() => worker)
    );
    mountAt(screen);
    await vi.waitFor(() => expect(container.querySelector('#hub-title')?.textContent).toBe(title), {
      timeout: 3000,
    });

    click(button(launch));
    act(() => worker.onmessage({ data: { result: standings } }));
    expect(worker.terminate).toHaveBeenCalledTimes(1);

    // Sort by name, so the order on the way back is state the table holds, not its default.
    click(button('Bot'));
    const sorted = rows();
    expect(sorted).toHaveLength(2);
    expect(sorted[0]).toContain('Blitz');

    const page = hubPage();
    const view = button('View last replay');
    view.scrollIntoView = vi.fn();
    page.scrollTop = 120;
    click(view);

    const { replay } = standings;
    expect(store.getState().currentReplay).toEqual({
      ...replay,
      metadata: { ...replay.metadata, competition: true },
    });
    expect(replay.metadata).not.toHaveProperty('competition');
    // Changing Settings re-renders App but shouldn't reconstruct an unchanged board.
    act(() => store.setState({ preferences: { ...store.getState().preferences, muted: true } }));
    expect(controller.updateReplayBoard).toHaveBeenCalledOnce();

    expect(rows()).toEqual(sorted);
    returnFromReplay(screen, page, view, 120);
    expect(rows()).toEqual(sorted);
    const sortedBy = hubPage().querySelector('th[aria-sort]');
    expect(sortedBy.textContent).toContain('Bot');
    expect(sortedBy.getAttribute('aria-sort')).toBe('ascending');
    expect(button('View last replay')).toBe(view);
    expect(view.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
    expect(Worker).toHaveBeenCalledOnce();
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });
});

it('keeps an expanded notable match open behind its replay and refocuses its Watch button', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async url => json(url === 'data/leaderboard.json' ? leaderboard : recording))
  );
  mountAt('onlineLeaderboard');
  await vi.waitFor(() => expect(button('Watch match 1')).toBeTruthy());

  const page = hubPage();
  const details = page.querySelector('details');
  details.open = true;
  page.scrollTop = 80;
  const watch = button('Watch match 1');

  click(watch);
  // The recording is fetched and verified before the screen changes.
  await act(() => vi.waitFor(() => expect(store.getState().screen).toBe('replay')));

  expect(store.getState().currentReplay.metadata).toMatchObject({
    bots: recording.metadata.bots,
    competition: true,
  });
  expect(details.open).toBe(true);
  returnFromReplay('onlineLeaderboard', page, watch, 80);
  expect(page.querySelector('details')).toBe(details);
  expect(details.open).toBe(true);
  expect(button('Watch match 1')).toBe(watch);
  // The leaderboard was fetched once, so the hub never remounted.
  expect(fetch.mock.calls.filter(([url]) => url === 'data/leaderboard.json')).toHaveLength(1);
});
