// @vitest-environment jsdom
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { App } from '../../src/ui/App.jsx';
import { NAV_TABS, REPO_URL } from '../../src/ui/menuChrome.jsx';
import { createGameStore } from '../../src/store/GameStore.js';
import { ATTRACT_SCREENS } from '../../src/controller/TitleAttractMode.js';
import { click, uiHost } from './fixtures.js';

const host = uiHost();
const rail = () => host.querySelector('nav[aria-label="Game screens"]');
const footer = () => host.querySelector('nav[aria-label="More game modes"]');
const labels = nav => [...nav.querySelectorAll('button')].map(b => b.textContent);
const button = label => [...host.querySelectorAll('button')].find(b => b.textContent === label);

function mount(screen, preferences) {
  const store = createGameStore({ screen, preferences });
  const goTo = id => vi.fn(() => store.setState({ screen: id }));
  const controller = {
    startNewGame: vi.fn(),
    goToTitle: goTo('title'),
    goToArena: goTo('arena'),
    goToTournament: goTo('tournament'),
    goToOnlineLeaderboard: goTo('onlineLeaderboard'),
  };
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 503 }));
  act(() => render(h(App, { store, controller }), host));
  return controller;
}

afterEach(() => vi.unstubAllGlobals());

const hubs = ['Arena', 'Tournament', 'Leaderboard'];
const waitForTitle = label =>
  vi.waitFor(() => expect(host.querySelector('h1')?.textContent).toBe(label), { timeout: 5000 });

it('loads the competition UI on demand and keeps navigation and focus when switching tabs', async () => {
  const controller = mount('title');
  expect(rail()).toBeNull();
  expect(labels(footer())).toEqual(hubs);
  expect(footer().querySelectorAll('[aria-hidden="true"]')).toHaveLength(hubs.length - 1);
  click(button('Arena'));
  expect(controller.goToArena).toHaveBeenCalledOnce();
  const nav = rail();
  expect(labels(nav)).toEqual(['Battle', ...hubs]);
  expect(footer()).toBeNull();
  await waitForTitle('Arena');
  expect(document.activeElement).toBe(button('Arena'));
  expect(nav.querySelectorAll('button svg[aria-hidden="true"]')).toHaveLength(hubs.length + 1);
  click(button('Arena'));
  expect(controller.goToArena).toHaveBeenCalledOnce();

  // Any rerender that remounts the rail would drop focus or move it to Tournament.
  button('Battle').focus();
  click(button('Tournament'));
  await waitForTitle('Tournament');
  expect(rail()).toBe(nav);
  expect(document.activeElement).toBe(button('Battle'));
  expect(nav.querySelector('[aria-current="page"]')).toBe(button('Tournament'));
  expect(controller.goToTournament).toHaveBeenCalledOnce();

  click(button('Leaderboard'));
  await waitForTitle('Leaderboard');
  expect(controller.goToOnlineLeaderboard).toHaveBeenCalledOnce();
  expect(rail()).toBe(nav);
  const guide = host.querySelector('a.hub-submit');
  expect(guide.href).toBe(`${REPO_URL}/blob/master/docs/BOT_GUIDE.md#submitting-your-bot`);
  expect(guide.rel).toContain('noopener');

  click(button('Battle'));
  expect(controller.goToTitle).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(button('Preview map'));
  click(document.activeElement);
  expect(controller.startNewGame).toHaveBeenCalledOnce();
});

it.each(hubs)('opens %s from the footer with the current tab focused', async label => {
  mount('title', { reducedMotion: 'on' });
  click(button(label));
  await waitForTitle(label);
  expect(rail().classList.contains('dw-topnav-drop')).toBe(false);
  expect(rail().querySelectorAll('[aria-current]')).toHaveLength(1);
  expect(rail().querySelector('[aria-current="page"]')).toBe(button(label));
  expect(document.activeElement).toBe(button(label));
});

it('keeps navigation out of map preview', () => {
  mount('mapPreview', { colorBlindMode: false });
  expect(host.querySelector('h1').textContent).toBe('Map preview');
  expect(rail()).toBeNull();
  expect(footer()).toBeNull();
});

it('only animates the backdrop behind the three bot screens', () => {
  expect(ATTRACT_SCREENS).toEqual(NAV_TABS.map(tab => tab.id).filter(id => id !== 'title'));
});

it('recovers to setup when there is no recording to open', () => {
  const controller = mount('replay');
  expect(controller.goToTitle).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(button('Preview map'));
  click(document.activeElement);
  expect(controller.startNewGame).toHaveBeenCalledOnce();
});
