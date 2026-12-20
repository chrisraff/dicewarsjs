// @vitest-environment jsdom
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { createGameStore } from '../../src/store/GameStore.js';
import { GameHUD } from '../../src/ui/GameHUD.jsx';
import { getAttackPreview, getLargestGroup } from '../../src/game/attackPreview.js';
import { COLORBLIND_PLAYER_COLORS_CSS, PLAYER_COLORS_CSS } from '../../src/renderer/constants.js';
import { crossroads } from '../helpers/tabletop.js';

let root;
const find = selector => root.querySelector(selector);
const players = () => [...root.querySelectorAll('.tt-roster .tt-player:not(.tt-label)')];
const names = ['You', 'Conqueror', 'Blitz', 'Survivor'];
function mount(overrides = {}) {
  const store = createGameStore({
    screen: 'playing',
    gameState: crossroads(),
    playerNames: names,
    awaitingInput: 'selectFrom',
    ...overrides,
  });
  const controller = {
    openQuitConfirm: vi.fn(),
    openRules: vi.fn(),
    toggleLargestGroup: vi.fn(),
    cancelSelection: vi.fn(),
  };
  const boardRef = vi.fn();
  act(() => render(h(GameHUD, { store, controller, boardRef }), root));
  return { store, controller, boardRef };
}
beforeEach(() => {
  root = document.createElement('div');
  document.body.appendChild(root);
});
afterEach(() => {
  act(() => render(null, root));
  root.remove();
});

describe('Tabletop HUD', () => {
  it('lends the renderer exactly one layout box and releases it on unmount', () => {
    const { store, boardRef } = mount();
    const viewport = find('.tt-map');
    expect(boardRef).toHaveBeenCalledWith(viewport);
    act(() =>
      store.setState({ attackPreview: getAttackPreview(store.getState().gameState, 1, 16) })
    );
    expect(find('.tt-map')).toBe(viewport);
    expect(boardRef).toHaveBeenCalledOnce();
    act(() => render(null, root));
    expect(boardRef).toHaveBeenLastCalledWith(null);
  });

  it('mounts nothing without a board and attaches after it arrives', () => {
    const { store, boardRef } = mount({ gameState: null });
    expect(root.textContent).toBe('');
    expect(boardRef).not.toHaveBeenCalled();
    act(() => store.setState({ gameState: crossroads() }));
    expect(boardRef).toHaveBeenCalledWith(find('.tt-map'));
  });

  it('shows the daily difficulty even with a different saved setup', () => {
    mount({
      config: { difficulty: 'custom' },
      dailyChallenge: { date: '2026-12-19', difficulty: 'standard' },
    });
    expect(find('.tt-turn .tt-label').textContent).toBe('standard · 4 players');
    expect(find('.tt-daily').textContent).toContain('Daily');
  });

  it('opens rules and uses the logo as the only way home in the header', () => {
    const { controller } = mount();
    act(() => find('button[aria-label="Rules: how to play"]').click());
    expect(controller.openRules).toHaveBeenCalledOnce();
    const home = find('button[aria-label="Dice Wars, return home"]');
    expect(home.getAttribute('aria-haspopup')).toBe('dialog');
    expect(home.querySelector('.tt-logo').textContent).toBe('DiceWars');
    expect(find('.tt-head').querySelectorAll('button')).toHaveLength(2);
    act(() => home.querySelector('.tt-logo').click());
    expect(controller.openQuitConfirm).toHaveBeenCalledOnce();
  });

  it('uses actual turn order, seat colors, land counts and stock', () => {
    const game = structuredClone(crossroads());
    game.players[2].stock = 8;
    mount({ gameState: game });
    expect(find('.tt-round').textContent).toBe('Round 3');
    expect(find('.tt-turn h2').textContent).toBe('Your turn');
    expect(players()).toHaveLength(4);
    for (const [i, el] of players().entries()) {
      const id = game.turnOrder[i];
      const player = game.players[id];
      expect(el.querySelector('.tt-name').textContent).toBe(names[id]);
      expect(el.querySelector('b').textContent).toBe(String(player.territoryCount));
      expect(el.querySelector('.tt-stock').textContent).toBe(String(player.stock));
      expect(el.style.getPropertyValue('--seat')).toBe(PLAYER_COLORS_CSS[id]);
    }
    expect(find('.tt-player[aria-current]').textContent).toContain('You');
    expect(find('.tt-group strong').textContent).toBe('4 connected');
  });

  it('repaints the badges and target after a preference change', () => {
    const game = crossroads();
    const { store } = mount({
      gameState: game,
      awaitingInput: 'selectTo',
      attackPreview: getAttackPreview(game, 1, 16),
    });
    const badge = () =>
      find('.tt-roster .tt-player[data-target] .tt-badge').style.getPropertyValue('--seat');
    expect(badge()).toBe(PLAYER_COLORS_CSS[3]);
    act(() => store.setState({ preferences: { colorBlindMode: true } }));
    expect(badge()).toBe(COLORBLIND_PLAYER_COLORS_CSS[3]);
    act(() => store.setState({ attackPreview: getAttackPreview(game, 1, 11) }));
    expect(badge()).toBe(COLORBLIND_PLAYER_COLORS_CSS[1]);
  });

  it('identifies repeated opponents, including the current player, without relying on color', () => {
    const game = { ...crossroads(), currentPlayerIndex: 1 };
    const { store } = mount({
      gameState: game,
      playerNames: ['You', 'Balanced AI', 'Balanced AI', 'Balanced AI'],
    });
    expect(find('.tt-turn h2').textContent).toBe('Balanced 3’s turn');
    expect(find('.tt-player[aria-current]').textContent).toContain('Balanced 3');
    expect(players()[2].textContent).toContain('Balanced 2');
    act(() => store.setState({ playerNames: [] }));
    expect(find('.tt-turn h2').textContent).toBe('Player 3’s turn');
  });

  it('keeps eliminated seats in the detailed stats only', () => {
    const game = structuredClone(crossroads());
    game.players[2].eliminated = true;
    mount({ gameState: game });
    expect(players()).toHaveLength(3);
    expect(find('.tt-roster').textContent).not.toContain('Blitz');
    const stats = find('.tt-stats [role="table"]');
    expect(stats.querySelectorAll('[role="row"]')).toHaveLength(5);
    expect(stats.querySelectorAll('[role="columnheader"]')).toHaveLength(4);
    expect(stats.querySelectorAll('[role="rowheader"]')).toHaveLength(4);
    expect(find('.tt-stats [data-out]').textContent).toContain('Blitz');
    expect(find('.tt-stats [data-out] .tt-out').textContent).toBe('Out');
  });

  it('opens all stats, contains keyboard input, and closes by control or backdrop', () => {
    mount();
    const dialog = find('dialog');
    dialog.showModal = vi.fn();
    dialog.close = vi.fn();
    const key = vi.fn();
    root.addEventListener('keydown', key);
    act(() => find('.tt-roster').click());
    expect(dialog.showModal).toHaveBeenCalledOnce();
    expect(dialog.textContent).toContain('Group');
    expect(dialog.textContent).toContain('Stock');
    const close = find('.tt-stats button');
    close.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', bubbles: true }));
    expect(key).not.toHaveBeenCalled();
    act(() => close.click());
    expect(dialog.close).toHaveBeenCalledOnce();
    act(() => dialog.click());
    expect(dialog.close).toHaveBeenCalledTimes(2);
  });

  it('shows the inspected group in place of a pending attack until dismissed', () => {
    const game = crossroads();
    const preview = getAttackPreview(game, 1, 16);
    const { store, controller } = mount({
      gameState: game,
      attackPreview: preview,
      awaitingInput: 'selectTo',
    });
    const group = find('.tt-group');
    act(() => group.click());
    expect(controller.toggleLargestGroup).toHaveBeenCalledOnce();
    act(() => store.setState({ supplyGroup: getLargestGroup(game.areas, 0) }));
    expect(group.getAttribute('aria-pressed')).toBe('true');
    expect(find('.tt-status').textContent).toContain('4 connected lands');
    expect(find('.tt-forecast')).toBeNull();
    expect(find('.tt-player[data-target]')).toBeNull();
    act(() => find('.tt-clear').click());
    expect(controller.cancelSelection).toHaveBeenCalledOnce();
    act(() => store.setState({ supplyGroup: null }));
    expect(find('.tt-forecast')).toBeTruthy();
  });

  it('leaves the turn tracker available to spectators without exposing player actions', () => {
    mount({
      humanPlayerIndex: null,
      awaitingInput: null,
      playerNames: ['Basic AI', 'Blitz', 'Adaptive AI', 'Lookahead AI'],
    });
    expect(find('.tt-group').disabled).toBe(true);
    expect(find('.tt-roster').disabled).toBe(false);
    expect(find('.tt-status').textContent).toContain('Watching the game');
    expect(find('.dw-end-turn')).toBeNull();
  });
});
