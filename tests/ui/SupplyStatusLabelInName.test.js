// @vitest-environment jsdom
/*
 * WCAG 2.5.3 Label in Name (#253): a voice-control user says the words on a
 * button, so each sidebar button's accessible name must start with its visible
 * text, in every state and in every layout whose CSS hides part of the label.
 */
import { readFileSync } from 'node:fs';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { createGame } from '../../src/engine/index.js';
import { getLargestGroup } from '../../src/game/attackPreview.js';
import { createGameStore } from '../../src/store/GameStore.js';
import { GameHUD } from '../../src/ui/GameHUD.jsx';
import { ROSTER_NAME } from '../../src/ui/SupplyStatus.jsx';
import { MAP_SIZE_PRESETS } from '../../src/utils/config.js';
import {
  accessibleName,
  hideLike,
  hidingSelectors,
  spokenWords,
  visibleText,
} from '../helpers/labelInName.js';
import { crossroads } from '../helpers/tabletop.js';

const css = readFileSync('src/ui/tabletop.css', 'utf8');
let root;
const find = selector => root.querySelector(selector);

function mount(overrides = {}) {
  const store = createGameStore({
    screen: 'playing',
    gameState: crossroads(),
    playerNames: ['You', 'Conqueror', 'Blitz', 'Survivor'],
    awaitingInput: 'selectFrom',
    ...overrides,
  });
  const controller = {
    openQuitConfirm: vi.fn(),
    openRules: vi.fn(),
    toggleLargestGroup: vi.fn(),
    cancelSelection: vi.fn(),
  };
  act(() => render(h(GameHUD, { store, controller, boardRef: vi.fn() }), root));
  return store;
}

/** The wide layout, each compact rule on its own, then every rule at once. */
function layouts(scope) {
  const selectors = hidingSelectors(css, scope);
  return [[], ...selectors.map(selector => [selector]), selectors];
}

/** Assert the name starts with `label` in every layout, and return the visible labels seen. */
function expectLabelInName(control, labelOf, scope) {
  const seen = [];
  for (const hidden of layouts(scope)) {
    const undo = hideLike(root, hidden);
    const label = spokenWords(labelOf(control));
    const name = spokenWords(accessibleName(control));
    // Prefixed with the layout, so a failure says which hiding rule broke it.
    const layout = `hidden: ${hidden.join(', ') || 'nothing'} |`;
    expect(name).toContain(label);
    expect(`${layout} ${name}`).toContain(`${layout} ${label}`);
    seen.push(label);
    undo();
  }
  return seen;
}

beforeEach(() => {
  root = document.createElement('div');
  document.body.appendChild(root);
});
afterEach(() => {
  act(() => render(null, root));
  root.remove();
});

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
      const seen = expectLabelInName(group(), visibleText, '.tt-group');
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
    expectLabelInName(group(), visibleText, '.tt-group');
    expect(accessibleName(group())).toContain('Blitz earns');
  });

  it('carries no aria-label to drift from the visible text', () => {
    mount();
    expect(group().hasAttribute('aria-label')).toBe(false);
    expect(group().hasAttribute('aria-labelledby')).toBe(false);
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
    const seen = expectLabelInName(roster(), heading, '.tt-roster');
    expect(seen[0]).toBe('turn order land stock');
    expect(seen).toContain('');
    expect(accessibleName(roster())).toBe(ROSTER_NAME);
    expect(ROSTER_NAME).toBe('Turn order, Land, Stock: all player stats');
  });

  it('holds with more than five players, where short screens drop the headings', () => {
    const game = createGame({ ...MAP_SIZE_PRESETS.large, playerCount: 8, seed: 7 });
    mount({ gameState: game, playerNames: [] });
    expect(roster().hasAttribute('data-many')).toBe(true);
    const seen = expectLabelInName(roster(), heading, '.tt-roster');
    expect(seen[0]).toBe('turn order land stock');
  });
});
