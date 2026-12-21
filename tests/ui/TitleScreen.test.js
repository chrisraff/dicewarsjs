// @vitest-environment jsdom
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { TitleScreen } from '../../src/ui/TitleScreen.jsx';
import { createGameStore } from '../../src/store/GameStore.js';
import { DIFFICULTY_MODES, lineupForMode } from '../../src/ai/difficultyModes.js';
import { LUCK_LEVELS } from '../../src/utils/config.js';
import {
  PLAYER_COLOR_NAMES,
  PLAYER_COLORS_CSS,
  COLORBLIND_PLAYER_COLOR_NAMES,
  COLORBLIND_PLAYER_COLORS_CSS,
} from '../../src/renderer/constants.js';
import { THEMES } from '../../src/renderer/themes.js';
import { declaredOnce } from '../helpers/cssSheets.js';
import { contrast } from '../helpers/contrast.js';
import { mockDialogs } from '../helpers/dialog.js';
import { uiHost, click } from './fixtures.js';

mockDialogs();
const host = uiHost();
const all = selector => [...host.querySelectorAll(selector)];
const button = label => all('button').find(b => b.textContent === String(label));
const choose = label => click(button(label));
const selected = label => host.querySelector(`[aria-label="${label}"] [aria-pressed="true"]`);
const hint = label => {
  const group = host.querySelector(`[role="group"][aria-label="${label}"]`);
  const el = document.getElementById(group.getAttribute('aria-describedby'));
  expect(el.getAttribute('aria-live')).toBe('polite');
  return el.textContent;
};
const dialog = () => host.querySelector('dialog[aria-label="Custom game"][open]');
const lineup = () => all('select').map(select => select.value);
const community = 'community:bigintersmind/connector';

function assign(slot, bot) {
  const select = all('select')[slot - 1]; // Seat zero is the human.
  act(() => {
    select.value = bot;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

function mount(config, props = {}) {
  const store = createGameStore(config && { config });
  const onStart = vi.fn();
  act(() => render(h(TitleScreen, { store, onStart, ...props }), host));
  function start(spectator = false) {
    choose(spectator ? 'AI vs AI' : 'Preview map');
    return onStart.mock.lastCall[0];
  }
  return { store, start, onStart };
}

afterEach(() => vi.restoreAllMocks());

it('opens on Preview map and leaves focus on the setup while choices change', () => {
  const onRules = vi.fn();
  const { onStart } = mount(undefined, {
    onRules,
    onDaily: vi.fn(),
    onNavigate: vi.fn(),
    error: 'Map generation failed',
  });
  expect(document.activeElement).toBe(button('Preview map'));
  expect(all('h1.sr-only, h2').map(heading => heading.textContent)).toEqual([
    'Dice Wars',
    'New game',
    'Daily Conquest',
  ]);
  expect(host.querySelector('[role="alert"]').textContent).toBe('Map generation failed');
  expect(all('.home-primary')).toEqual([button('Preview map')]);
  expect(host.querySelector('footer button')).toBe(button('AI vs AI'));
  expect(button('AI vs AI').getAttribute('aria-label')).toMatch(/^AI vs AI/);
  button('Small').focus();
  choose('Small');
  expect(document.activeElement).toBe(button('Small'));
  choose('How to play');
  expect(onRules).toHaveBeenCalledOnce();
  expect(onStart).not.toHaveBeenCalled();
});

it('offers one active choice per group and starts with the classic defaults', () => {
  const { start } = mount({});
  expect(all('[role="group"]').map(g => g.getAttribute('aria-label'))).toEqual([
    'Players',
    'Map size',
    'Difficulty',
  ]);
  expect(all('[aria-pressed="true"]').map(b => b.textContent)).toEqual(['7', 'Medium', 'Standard']);
  expect(all('[aria-label="Difficulty"] button').map(b => b.textContent)).toEqual([
    'Easy',
    'Standard',
    'Hard',
    'Custom',
  ]);
  expect(hint('Players')).toBe('You + 6 bots');
  expect(hint('Map size')).toBe('Up to 32 territories');
  expect(all('select, [aria-label="Your luck"]')).toEqual([]);
  expect(start()).toEqual({
    playerCount: 7,
    spectator: false,
    mapSize: 'medium',
    difficulty: 'standard',
    luck: 0,
    aiAssignments: [null, ...Array(6).fill('ai_default')],
  });
});

it.each([
  [2, 'Easy', 'Small', 20, false],
  [8, 'Hard', 'Large', 48, true],
])('previews the selected %i-player %s setup', (playerCount, mode, size, limit, spectator) => {
  const { start } = mount();
  choose(playerCount);
  choose(mode);
  choose(size);
  const difficulty = mode.toLowerCase();
  expect(hint('Players')).toBe(playerCount === 2 ? 'You + 1 bot' : 'You + 7 bots');
  expect(hint('Map size')).toBe(`Up to ${limit} territories`);
  expect(selected('Map size')).toBe(button(size));
  expect(start(spectator)).toEqual({
    playerCount,
    spectator,
    mapSize: size.toLowerCase(),
    difficulty,
    luck: 0,
    aiAssignments: lineupForMode(difficulty, playerCount),
  });
});

it('keeps the other settings when a saved map size has been retired', () => {
  const { start } = mount({ mapSize: 'obsolete', playerCount: 4, difficulty: 'easy' });
  expect(start()).toMatchObject({ mapSize: 'medium', playerCount: 4, difficulty: 'easy' });
});

it('joins each map thumbnail along full hexagon edges', () => {
  mount();
  for (const [size, count] of [
    ['Small', 4],
    ['Medium', 9],
    ['Large', 15],
  ]) {
    const tiles = button(size).querySelectorAll('polygon');
    expect(tiles).toHaveLength(count);
    const edges = new Set();
    for (const tile of tiles) {
      const points = tile.getAttribute('points').split(' ');
      expect(points).toHaveLength(6);
      const sides = points.map((point, i) => [point, points.at(i - 1)]);
      if (edges.size) expect(sides.some(([a, b]) => edges.has(`${b} ${a}`))).toBe(true);
      for (const [a, b] of sides) edges.add(`${a} ${b}`);
    }
  }
});

it('restores a truncated preset and uses its next seats when opening Custom', () => {
  const { start } = mount({
    playerCount: 2,
    mapSize: 'large',
    difficulty: 'hard',
    aiAssignments: lineupForMode('hard', 2),
  });
  expect(selected('Map size')).toBe(button('Large'));
  choose(4);
  expect(start().aiAssignments).toEqual(lineupForMode('hard', 4));
  choose('Custom');
  expect(lineup()).toEqual(['ai_conqueror', 'ai_blitz', 'ai_survivor']);
  assign(1, 'ai_lookahead');
  choose('Apply');
  expect(start().aiAssignments).toEqual([null, 'ai_lookahead', 'ai_blitz', 'ai_survivor']);
  expect(DIFFICULTY_MODES.hard.lineup[1]).toBe('ai_conqueror');
});

it('groups visible bots after luck and before Apply, with the first seat reserved for you', () => {
  mount({ playerCount: 3 });
  expect(button('Custom').getAttribute('aria-haspopup')).toBe('dialog');
  choose('Custom');
  expect(dialog().textContent).toContain('You (human)');
  expect(
    all('[aria-label="Your luck"], select, dialog .home-primary').map(el => el.tagName)
  ).toEqual(['DIV', 'SELECT', 'SELECT', 'BUTTON']);
  const groups = [...host.querySelector('select').querySelectorAll('optgroup')];
  expect(groups.map(g => g.label)).toEqual(['Self-Play', 'General', 'Community']);
  const ids = g => [...g.children].map(opt => opt.value);
  expect(ids(groups[0])).toEqual(['ai_conqueror', 'ai_blitz', 'ai_survivor']);
  expect(ids(groups[1])).toEqual([
    'ai_lookahead',
    'ai_strategist',
    'ai_adaptive',
    'ai_default',
    'ai_defensive',
    'ai_example',
  ]);
  expect(ids(groups[2])).toContain(community);
  expect(ids(groups[2]).every(id => id.startsWith('community:'))).toBe(true);
});

it('preserves community bots, duplicates and luck on both routes, then resets to fair dice on a preset', () => {
  const { start } = mount({ playerCount: 4 });
  choose('Custom');
  assign(1, community);
  assign(2, 'ai_strategist');
  assign(3, 'ai_strategist');
  for (const level of LUCK_LEVELS) {
    choose(level.name);
    expect(selected('Your luck')).toBe(button(level.name));
    expect(hint('Your luck')).toBe(level.blurb);
  }
  expect(hint('Difficulty')).toBe('Fair dice');
  expect(selected('Difficulty')).toBe(button('Standard'));
  choose('Apply');
  expect(hint('Difficulty')).toBe('Very lucky');
  expect(selected('Difficulty')).toBe(button('Custom'));
  for (const spectator of [false, true]) {
    expect(start(spectator)).toMatchObject({
      spectator,
      difficulty: 'custom',
      luck: 2,
      aiAssignments: [null, community, 'ai_strategist', 'ai_strategist'],
    });
  }
  choose('Easy');
  expect(hint('Difficulty')).toBe('Fair dice');
  choose('Custom');
  expect(selected('Your luck')).toBe(button('Normal'));
  expect(lineup()).toEqual(lineupForMode('easy', 4).slice(1));
});

it.each(['cancel', 'click', 'close button'])(
  'drops draft edits on %s and preserves the saved custom setup',
  action => {
    const { start, onStart } = mount({
      difficulty: 'custom',
      aiAssignments: [null, 'ai_lookahead'],
      playerCount: 2,
      luck: 1,
    });
    choose(3);
    choose('Custom');
    expect(selected('Your luck')).toBe(button('Lucky'));
    expect(lineup()).toEqual(['ai_lookahead', 'ai_default']);
    assign(1, 'ai_strategist');
    choose('Very lucky');
    if (action === 'close button')
      click(dialog().querySelector('[aria-label="Close Custom game"]'));
    else act(() => dialog().dispatchEvent(new Event(action, { cancelable: true })));
    expect(dialog()).toBeNull();
    expect(onStart).not.toHaveBeenCalled();
    expect(start()).toMatchObject({
      difficulty: 'custom',
      luck: 1,
      aiAssignments: [null, 'ai_lookahead', 'ai_default'],
    });
  }
);

it.each([
  ['hard', 2, /2.*"hard"/],
  ['custom', 5, /5/],
  ['easy', 0, null],
])('validates stored %s luck %i', (difficulty, luck, warning) => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const { start } = mount({ difficulty, luck });
  if (warning) expect(warn).toHaveBeenCalledWith(expect.stringMatching(warning));
  else expect(warn).not.toHaveBeenCalled();
  expect(start().luck).toBe(0);
  choose('Custom');
  expect(selected('Your luck')).toBe(button('Normal'));
});

it('updates each seat name, select label and badge when the palette changes mid-edit', () => {
  const { store } = mount({ playerCount: 8 });
  choose('Custom');
  function checkPalette(names, colors) {
    const seats = all('.custom-seat');
    expect(seats).toHaveLength(8);
    for (const [i, seat] of seats.entries()) {
      expect(seat.textContent).toContain(names[i]);
      expect(seat.querySelector('.tt-badge').style.getPropertyValue('--seat')).toBe(colors[i]);
      if (i)
        expect(seat.querySelector('select').getAttribute('aria-label')).toBe(
          `Bot for ${names[i]} player`
        );
    }
  }
  checkPalette(PLAYER_COLOR_NAMES, PLAYER_COLORS_CSS);
  act(() => store.setState({ preferences: { colorBlindMode: true } }));
  checkPalette(COLORBLIND_PLAYER_COLOR_NAMES, COLORBLIND_PLAYER_COLORS_CSS);
});

it('keeps badge outlines visible at both ends of each panel gradient', () => {
  expect(declaredOnce('home', '.custom-seat .tt-badge', 'border')).toBe(
    '1px solid var(--ui-border-strong)'
  );
  for (const theme of Object.values(THEMES)) {
    for (const panel of [theme.uiTableSurface, theme.uiTableBase]) {
      expect(contrast(theme.uiBorderStrong, panel)).toBeGreaterThan(2);
    }
  }
});
