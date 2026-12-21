// @vitest-environment jsdom
/**
 * MapPreview tests
 *
 * Covers setup and starting seat details, accepting or rerolling the board,
 * returning to setup, and warnings for community bots that could not load.
 */

import { readFileSync } from 'node:fs';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { App } from '../../src/ui/App.jsx';
import { MapPreview, describeSetup } from '../../src/ui/MapPreview.jsx';
import { createGameStore } from '../../src/store/GameStore.js';
import { crossroads } from '../helpers/tabletop.js';
import { THEMES } from '../../src/renderer/themes.js';
import { contrast, surface, WCAG } from '../helpers/contrast.js';

const css = readFileSync('src/ui/mapPreview.css', 'utf8');
let container;

function renderPreview(overrides = {}) {
  const store = createGameStore(overrides);
  const onAccept = vi.fn();
  const onReject = vi.fn();
  const onBack = vi.fn();

  container = document.createElement('div');
  document.body.appendChild(container);

  act(() => {
    render(h(MapPreview, { store, onAccept, onReject, onBack }), container);
  });

  return { store, onAccept, onReject, onBack };
}

const backBtn = () => container.querySelector('button[aria-label="Back to setup"]');
const buttonByText = text =>
  Array.from(container.querySelectorAll('button')).find(b => b.textContent.trim() === text);

/** Escape as the browser fires it: bubbling and cancelable. */
const pressEscape = (target = window) =>
  act(() => {
    target.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    );
  });

afterEach(() => {
  if (container) {
    act(() => render(null, container));
    if (container.parentNode) document.body.removeChild(container);
    container = null;
  }
});

describe('describeSetup', () => {
  it('names players, map size and difficulty preset in plain case', () => {
    expect(describeSetup({ playerCount: 7, mapSize: 'medium', difficulty: 'hard' })).toBe(
      '7 players · medium map · hard'
    );
  });

  it('says "custom" for a hand-picked lineup', () => {
    expect(describeSetup({ playerCount: 4, mapSize: 'small', difficulty: 'custom' })).toBe(
      '4 players · small map · custom'
    );
  });

  it('leaves out anything missing or unrecognised rather than printing junk', () => {
    expect(describeSetup({ playerCount: 5 })).toBe('5 players');
    expect(describeSetup({ mapSize: 'large', difficulty: 'nightmare' })).toBe('large map');
    expect(describeSetup({ playerCount: '7', mapSize: 42 })).toBe('');
    expect(describeSetup()).toBe('');
  });

  /*
   * The luck part is read off the engine's resolved handicap, not the store's
   * remembered rung: they differ for a spectator game, which keeps the pick but
   * derives no handicap (see the render cases below).
   */
  const SETUP = { playerCount: 7, mapSize: 'medium', difficulty: 'custom' };

  it('names the luck rung the game is actually being played at (#179)', () => {
    expect(describeSetup(SETUP, { playerId: 0, level: 1 })).toBe(
      '7 players · medium map · custom · lucky'
    );
    expect(describeSetup(SETUP, { playerId: 0, level: 2 })).toBe(
      '7 players · medium map · custom · very lucky'
    );
  });

  it('says nothing about luck without a handicap', () => {
    const plain = '7 players · medium map · custom';
    expect(describeSetup(SETUP, null)).toBe(plain);
    expect(describeSetup(SETUP)).toBe(plain);
    // The remembered rung alone never prints — only the engine's handicap does.
    expect(describeSetup({ ...SETUP, luck: 2 }, null)).toBe(plain);
  });

  /*
   * The engine accepts levels the ladder doesn't name (up to MAX_HANDICAP_LEVEL).
   * An active handicap must still show up — printing nothing would make the line
   * identical to a fair game's, which is a false claim, not a missing detail.
   */
  it('still flags an active handicap whose level the ladder cannot name', () => {
    expect(describeSetup(SETUP, { playerId: 0, level: 8 })).toBe(
      '7 players · medium map · custom · luck level 8'
    );
  });
});

describe('MapPreview', () => {
  it('reserves space for the controls and hands Pixi the new map slot when play starts', () => {
    const store = createGameStore({
      screen: 'mapPreview',
      gameState: crossroads(),
      playerNames: ['You', 'Conqueror', 'Blitz', 'Survivor'],
    });
    const controller = {
      acceptMap: () => store.setState({ screen: 'playing', awaitingInput: 'selectFrom' }),
    };
    const boardRef = vi.fn();
    container = document.createElement('div');
    document.body.appendChild(container);
    act(() => render(h(App, { store, controller, boardRef }), container));

    const slot = container.querySelector('.dw-preview-map');
    expect(slot).toBeTruthy();
    expect(boardRef).toHaveBeenLastCalledWith(slot);
    expect(container.querySelector('.preview-header').contains(backBtn())).toBe(true);
    const dock = container.querySelector('.dw-preview-dock');
    for (const control of [buttonByText('Play'), buttonByText('New map')]) {
      expect(dock.contains(control)).toBe(true);
    }
    act(() => store.setState({ aiLoadWarnings: ['Using Balanced AI instead.'] }));
    expect(dock.contains(container.querySelector('[role="alert"]'))).toBe(true);
    expect(boardRef).toHaveBeenCalledOnce();

    act(() => buttonByText('Play').click());
    const playing = container.querySelector('.tt-map');
    expect(playing).toBeTruthy();
    expect(boardRef).toHaveBeenLastCalledWith(playing);
    expect(slot.isConnected).toBe(false);
  });

  it('shows a map preview title and actions without an unnecessary alert', () => {
    renderPreview();
    expect(buttonByText('Play')).toBeTruthy();
    expect(buttonByText('New map')).toBeTruthy();
    expect(backBtn()).toBeTruthy();
    expect(container.querySelector('h1').textContent).toBe('Map preview');
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it('describes the setup on the focused Play button', () => {
    renderPreview({ config: { playerCount: 5, mapSize: 'large', difficulty: 'hard' } });
    const description = document.activeElement.getAttribute('aria-describedby');
    expect(document.getElementById(description).textContent).toContain(
      '5 players · large map · hard'
    );
  });

  it("describes the store's default setup", () => {
    renderPreview();
    expect(container.textContent).toContain('7 players · medium map · standard');
  });

  it("names the setup's luck from the game being previewed (#179)", () => {
    renderPreview({
      config: { playerCount: 4, mapSize: 'medium', difficulty: 'hard', luck: 1 },
      gameState: { config: { handicap: { playerId: 0, level: 1 } } },
    });
    expect(container.textContent).toContain('lucky');
  });

  it('says nothing about luck on a spectator board that kept the rung', () => {
    /*
     * The controller stores the picked rung even for AI vs AI, where there is no
     * human seat, so the engine's handicap is null. Reading config.luck here
     * would label this board "very lucky" — it isn't.
     */
    renderPreview({
      config: { playerCount: 4, mapSize: 'medium', difficulty: 'hard', luck: 2 },
      gameState: { config: { handicap: null } },
    });
    expect(container.textContent).toContain('4 players · medium map · hard');
    expect(container.textContent).not.toContain('lucky');
  });

  it('updates the opening color, land and turn order from the board and palette', () => {
    const board = crossroads();
    const { store } = renderPreview({ gameState: board });
    const seat = container.querySelector('.preview-seat');
    expect(seat.textContent).toContain('You’re Lavender');
    expect(seat.textContent).toContain(
      `${board.players[0].territoryCount} territories · You go first`
    );
    const badge = seat.querySelector('.tt-badge');
    const original = badge.style.getPropertyValue('--seat');

    act(() => store.setState({ preferences: { colorBlindMode: true } }));
    expect(seat.textContent).toContain('You’re Blue');
    expect(badge.style.getPropertyValue('--seat')).not.toBe(original);
    const newBoard = {
      ...board,
      turnOrder: [1, 2, 3, 0],
      players: board.players.map(p => (p.id === 0 ? { ...p, territoryCount: 1 } : p)),
    };
    act(() => store.setState({ gameState: newBoard }));
    expect(seat.textContent).toContain('1 territory · You go fourth');
    expect(document.activeElement).toBe(buttonByText('Play'));
  });

  it('identifies an AI match and its first seat with the same actions', () => {
    const { onAccept, onReject } = renderPreview({
      humanPlayerIndex: null,
      gameState: { ...crossroads(), turnOrder: [1, 2, 0, 3] },
    });
    expect(container.textContent).toContain('AI vs AI');
    expect(container.textContent).toContain('Coral goes first');
    expect(container.textContent).not.toContain('You’re');
    expect(document.activeElement).toBe(buttonByText('Watch'));
    act(() => buttonByText('New map').click());
    act(() => buttonByText('Watch').click());
    expect(onReject).toHaveBeenCalledOnce();
    expect(onAccept).toHaveBeenCalledOnce();
  });

  it('PLAY starts the game and NEW MAP rerolls the board', () => {
    const { onAccept, onReject, onBack } = renderPreview();

    act(() => buttonByText('Play').click());
    expect(onAccept).toHaveBeenCalledTimes(1);

    act(() => buttonByText('New map').click());
    expect(onReject).toHaveBeenCalledTimes(1);

    expect(onBack).not.toHaveBeenCalled();
  });

  it('focuses PLAY on arrival so Enter carries straight through from Preview map', () => {
    renderPreview();
    expect(document.activeElement).toBe(buttonByText('Play'));
  });

  it('offers a way back to the setup screen', () => {
    const { onBack, onAccept, onReject } = renderPreview();

    const back = backBtn();
    expect(back).toBeTruthy();
    expect(back.textContent).toContain('Back');
    act(() => back.click());

    expect(onBack).toHaveBeenCalledTimes(1);
    expect(onAccept).not.toHaveBeenCalled();
    expect(onReject).not.toHaveBeenCalled();
  });

  it('omits the BACK button when no onBack is supplied', () => {
    const store = createGameStore();
    container = document.createElement('div');
    document.body.appendChild(container);
    act(() => {
      render(h(MapPreview, { store, onAccept: vi.fn(), onReject: vi.fn() }), container);
    });
    expect(backBtn()).toBeNull();
    expect(buttonByText('Play')).toBeTruthy();
  });

  it('returns to the setup screen on Escape', () => {
    const { onBack } = renderPreview();
    pressEscape();
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('ignores an Escape another handler already consumed (open settings dropdown)', () => {
    const { onBack } = renderPreview();
    const consume = e => e.preventDefault();
    document.addEventListener('keydown', consume);
    try {
      pressEscape(document);
    } finally {
      document.removeEventListener('keydown', consume);
    }
    expect(onBack).not.toHaveBeenCalled();
  });

  it('ignores other keys and stops listening once unmounted', () => {
    const { onBack } = renderPreview();

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(onBack).not.toHaveBeenCalled();

    act(() => render(null, container));
    pressEscape();
    expect(onBack).not.toHaveBeenCalled();
  });

  it('announces bot replacements and lets keyboard users scroll a long warning list', () => {
    const message =
      'Player 2: community bot "broken/bot" could not load. Using Balanced AI instead.';
    renderPreview({ aiLoadWarnings: [message] });

    const alert = container.querySelector('[role="alert"]');
    expect(alert).toBeTruthy();
    expect(alert.textContent).toContain('broken/bot');
    expect(alert.tabIndex).toBe(0);
    expect(alert.classList.contains('preview-warnings')).toBe(true);
    expect(css).toMatch(/\.preview-warnings\s*\{[^}]*overflow-y: auto/);
  });
});

/*
 * The banner is the one place a community bot's failure to load is announced,
 * and it is read against the board, so its backing has to be the theme's — not
 * the 60% black it used to carry, which put navy text on charcoal at 2.6:1 in
 * the light theme (#220).
 */
describe('MapPreview — bot-load warning legibility (#220)', () => {
  const banner = () => container.querySelector('[role="alert"]').firstElementChild;

  it('backs the warning with the overlay token rather than a fixed black', () => {
    renderPreview({ aiLoadWarnings: ['Player 2: community bot could not load.'] });
    expect(banner().matches('.preview-warnings > div')).toBe(true);
    expect(css).toMatch(/\.preview-warnings > div\s*\{[^}]*background: var\(--ui-overlay-bg\)/);
    expect(css).toMatch(/\.preview-warnings > div\s*\{[^}]*color: var\(--ui-text\)/);
  });

  it('outlines the warning like the other cards instead of with an accent side stripe (#224)', () => {
    expect(css).toMatch(
      /\.preview-warnings > div\s*\{[^}]*border: 1px solid var\(--ui-table-rim\)/
    );
    expect(css).not.toMatch(/\.preview-warnings > div\s*\{[^}]*border-left/);
  });

  it.each(['dark', 'light'])('reads at 4.5:1 on the %s theme', name => {
    const theme = THEMES[name];
    // The overlay is translucent, so flatten it over the page to get the
    // surface the text really sits on.
    const backing = surface(theme.bodyBg, theme.uiOverlayBg);
    expect(contrast(theme.uiText, backing)).toBeGreaterThanOrEqual(WCAG.AA_TEXT);
  });
});
