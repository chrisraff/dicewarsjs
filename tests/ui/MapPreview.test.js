// @vitest-environment jsdom
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { App } from '../../src/ui/App.jsx';
import { createGameStore } from '../../src/store/GameStore.js';
import { declaredOnce } from '../helpers/cssSheets.js';
import { click, makeGameState, press, uiHost } from './fixtures.js';

const host = uiHost();
const find = selector => host.querySelector(selector);
const button = label => [...host.querySelectorAll('button')].find(b => b.textContent === label);

function mount(overrides = {}) {
  const store = createGameStore({ screen: 'mapPreview', gameState: makeGameState(), ...overrides });
  const controller = {
    acceptMap: vi.fn(() => store.setState({ screen: 'playing', awaitingInput: 'selectFrom' })),
    rejectMap: vi.fn(),
    goToTitle: vi.fn(),
  };
  const boardRef = vi.fn();
  act(() => render(h(App, { store, controller, boardRef }), host));
  return { store, boardRef, ...controller };
}

it('focuses Play and keeps warnings and actions outside the renderer slot until play starts', () => {
  const { store, boardRef } = mount();
  const slot = find('.dw-preview-map');
  const dock = find('.dw-preview-dock');
  expect(boardRef).toHaveBeenLastCalledWith(slot);
  expect(document.activeElement).toBe(button('Play'));
  expect(find('h1').textContent).toBe('Map preview');
  expect(find('#preview-setup').textContent).toBe('7 players · medium map · standard');
  for (const label of ['Play', 'New map']) expect(dock.contains(button(label))).toBe(true);
  expect(find('[role="alert"]')).toBeNull();
  act(() =>
    store.setState({ aiLoadWarnings: ['Player 2: broken/bot could not load. Using Default.'] })
  );
  const alert = find('[role="alert"]');
  expect(alert.textContent).toContain('broken/bot');
  expect(dock.contains(alert)).toBe(true);
  expect(alert.tabIndex).toBe(0);
  expect(declaredOnce('mapPreview', '.preview-warnings', 'overflow-y')).toBe('auto');
  expect(alert.firstElementChild.matches('.preview-warnings > div')).toBe(true);
  const warning = prop => declaredOnce('mapPreview', '.preview-warnings > div', prop);
  expect(warning('background')).toBe('var(--ui-overlay-bg)');
  expect(warning('color')).toBe('var(--ui-text)');
  expect(boardRef).toHaveBeenCalledOnce();
  click(button('Play'));
  expect(slot.isConnected).toBe(false);
  expect(boardRef).toHaveBeenLastCalledWith(find('.tt-map'));
});

it.each([
  [1, ' · lucky'],
  [2, ' · very lucky'],
  [8, ' · luck level 8'],
  [null, ''],
])(
  'describes the resolved handicap %s on the primary control even if the saved rung differs',
  (level, suffix) => {
    const handicap = level && { playerId: 0, level };
    mount({
      humanPlayerIndex: level ? 0 : null,
      config: { playerCount: 4, mapSize: 'large', difficulty: 'custom', luck: 2 },
      gameState: makeGameState({ config: { handicap } }),
    });
    const id = document.activeElement.getAttribute('aria-describedby');
    expect(document.getElementById(id).textContent).toBe(`4 players · large map · custom${suffix}`);
  }
);

it('updates seat, palette and turn order after a reroll without reclaiming focus', () => {
  const { store, rejectMap } = mount();
  const seat = find('.preview-seat');
  expect(seat.textContent).toContain('You’re Lavender');
  expect(seat.textContent).toContain('2 territories · You go first');
  const badge = seat.querySelector('.tt-badge');
  const before = badge.style.getPropertyValue('--seat');
  button('New map').focus();
  click(button('New map'));
  expect(rejectMap).toHaveBeenCalledOnce();
  const next = makeGameState({ turnOrder: [1, 0] });
  next.players[0].territoryCount = 1;
  act(() => store.setState({ gameState: next, preferences: { colorBlindMode: true } }));
  expect(seat.textContent).toContain('You’re Blue');
  expect(seat.textContent).toContain('1 territory · You go second');
  expect(badge.style.getPropertyValue('--seat')).not.toBe(before);
  expect(document.activeElement).toBe(button('New map'));
});

it('names the first AI seat and opens on Watch for spectators', () => {
  const { acceptMap } = mount({
    humanPlayerIndex: null,
    gameState: makeGameState({ turnOrder: [1, 0] }),
  });
  expect(host.textContent).toContain('AI vs AI');
  expect(host.textContent).toContain('Coral goes first');
  expect(document.activeElement).toBe(button('Watch'));
  click(button('Watch'));
  expect(acceptMap).toHaveBeenCalledOnce();
});

it('handles Back and unclaimed Escape until unmount', () => {
  const { goToTitle, acceptMap, rejectMap } = mount({
    config: { mapSize: 'small', difficulty: 'obsolete' },
  });
  expect(find('#preview-setup').textContent).toBe('small map');
  document.addEventListener('keydown', e => e.preventDefault(), { once: true });
  press('Escape');
  press('Enter');
  expect(goToTitle).not.toHaveBeenCalled();
  click(find('.preview-header [aria-label="Back to setup"]'));
  press('Escape');
  act(() => render(null, host));
  press('Escape');
  expect(goToTitle).toHaveBeenCalledTimes(2);
  expect(acceptMap).not.toHaveBeenCalled();
  expect(rejectMap).not.toHaveBeenCalled();
});
