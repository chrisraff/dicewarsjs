// @vitest-environment jsdom
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { createGameStore } from '../../src/store/GameStore.js';
import { GameHUD } from '../../src/ui/GameHUD.jsx';
import { getAttackPreview, getLargestGroup } from '../../src/game/attackPreview.js';
import { COLORBLIND_PLAYER_COLORS_CSS, PLAYER_COLORS_CSS } from '../../src/renderer/constants.js';
import { crossroads } from '../helpers/tabletop.js';
import { createGame } from '../../src/engine/index.js';
import { MAP_SIZE_PRESETS } from '../../src/utils/config.js';
import { accessibleName, spokenWords, visibleText } from '../helpers/labelInName.js';
import { rules, selectorList, pick } from '../helpers/cssSheets.js';
import { click, uiHost } from './fixtures.js';

const root = uiHost();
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
  const controller = { toggleLargestGroup() {} };
  act(() => render(h(GameHUD, { store, controller }), root));
  return store;
}

describe('Tabletop HUD', () => {
  it('mounts nothing without a board and attaches after it arrives', () => {
    const store = mount({ gameState: null });
    expect(root.textContent).toBe('');
    act(() => store.setState({ gameState: crossroads() }));
    expect(find('.tt-map')).toBeTruthy();
  });

  it('shows the daily difficulty even with a different saved setup', () => {
    mount({
      config: { difficulty: 'custom' },
      dailyChallenge: { date: '2026-12-19', difficulty: 'standard' },
    });
    expect(find('.tt-turn .tt-label').textContent).toBe('standard · 4 players');
    expect(find('.tt-daily').textContent).toContain('Daily');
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
    const store = mount({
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
    const store = mount({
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
    click(find('.tt-roster'));
    expect(dialog.showModal).toHaveBeenCalledOnce();
    expect(dialog.textContent).toContain('Group');
    expect(dialog.textContent).toContain('Stock');
    const close = find('.tt-stats button');
    close.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', bubbles: true }));
    root.removeEventListener('keydown', key);
    expect(key).not.toHaveBeenCalled();
    click(close);
    expect(dialog.close).toHaveBeenCalledOnce();
    click(dialog);
    expect(dialog.close).toHaveBeenCalledTimes(2);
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

// Voice control uses the words visible in each layout. Test the full width,
// each compact rule by itself and all the hiding rules together (#253).
function checkLabels(scope, labelOf = visibleText) {
  const control = find(scope);
  const selectors = [
    ...new Set(
      rules('tabletop')
        .filter(({ body }) => pick(body, 'display').includes('none'))
        .flatMap(rule => selectorList(rule.selectors))
        .filter(selector => selector.includes(scope))
    ),
  ];
  const layouts = [[], ...selectors.map(s => [s]), selectors];
  return layouts.map(hidden => {
    const nodes = hidden.flatMap(s => [...root.querySelectorAll(s)]);
    for (const el of nodes) el.style.display = 'none';
    const label = spokenWords(labelOf(control));
    const name = spokenWords(accessibleName(control));
    expect(name.slice(0, label.length)).toBe(label);
    for (const el of nodes) el.style.display = '';
    return label;
  });
}

describe('Largest group button: label in name (#253)', () => {
  const group = () => find('.tt-group');
  const variants = {
    'own turn': {},
    'own turn, inspecting the group': {
      supplyGroup: getLargestGroup(crossroads().areas, 0),
    },
    "a bot's turn": { gameState: { ...crossroads(), currentPlayerIndex: 1 } },
    'spectating a bot': { humanPlayerIndex: null, awaitingInput: null },
  };

  for (const [variant, overrides] of Object.entries(variants)) {
    it(`starts its name with the visible text on ${variant}, in every layout`, () => {
      mount(overrides);
      const seen = checkLabels('.tt-group');
      // The wide layout shows the full label; a compact one keeps only the count.
      expect(seen[0]).toMatch(/largest group \d+ connected$/);
      expect(seen).toContain(seen[0].replace(/^.*largest group /, ''));
    });
  }

  it('keeps the owner, the territory count and the dice it earns after the visible text', () => {
    const store = mount();
    expect(accessibleName(group()).replace(/\s+/g, ' ')).toBe(
      'Largest group 4 connected territories, you earn 4 dice at turn end'
    );
    act(() => store.setState({ gameState: { ...crossroads(), currentPlayerIndex: 1 } }));
    expect(accessibleName(group()).replace(/\s+/g, ' ')).toBe(
      'Your largest group 4 connected territories, you earn 4 dice at turn end'
    );
    act(() => store.setState({ humanPlayerIndex: null }));
    expect(accessibleName(group()).replace(/\s+/g, ' ')).toMatch(
      /^Largest group \d+ connected territories, Blitz earns \d+ dice at turn end$/
    );
  });

  it('names a one-territory group in the singular', () => {
    const game = structuredClone(crossroads());
    game.players[0].largestGroup = 1;
    mount({ gameState: game });
    expect(accessibleName(group()).replace(/\s+/g, ' ')).toBe(
      'Largest group 1 connected territory, you earn 1 die at turn end'
    );
  });

  // Turn order is [0, 2, 1, 3], so currentPlayerIndex 1 is Blitz's turn.
  it('names the current player once the human is out', () => {
    const game = structuredClone({ ...crossroads(), currentPlayerIndex: 1 });
    game.players[0].eliminated = true;
    mount({ gameState: game });
    checkLabels('.tt-group');
    expect(accessibleName(group())).toContain('Blitz earns');
  });
});

describe('Turn order button: label in name (#253)', () => {
  const roster = () => find('.tt-roster');
  // The rows are the roster's data; its label is the heading row above them,
  // whose cells are grid items and so read as separate words.
  const heading = control => {
    const label = control.querySelector('.tt-label');
    if (label.style.display === 'none') return '';
    return [...label.children].map(visibleText).join(' ');
  };

  it('starts its name with the visible headings in every layout', () => {
    mount();
    const seen = checkLabels('.tt-roster', heading);
    expect(seen[0]).toBe('turn order land stock');
    expect(seen).toContain('');
    expect(accessibleName(roster())).toBe('Turn order, Land, Stock: all player stats');
  });

  it('holds with more than five players, where short screens drop the headings', () => {
    const game = createGame({ ...MAP_SIZE_PRESETS.large, playerCount: 8, seed: 7 });
    mount({ gameState: game, playerNames: [] });
    expect(roster().hasAttribute('data-many')).toBe(true);
    const seen = checkLabels('.tt-roster', heading);
    expect(seen[0]).toBe('turn order land stock');
  });
});
