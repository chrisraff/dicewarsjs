// @vitest-environment jsdom
/**
 * Cover setup and spectator payloads, Custom drafts, saved choices,
 * accessible navigation and the title screen's reading order.
 */

import { readFileSync } from 'node:fs';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { TitleScreen } from '../../src/ui/TitleScreen.jsx';
import { createGameStore } from '../../src/store/GameStore.js';
import { DIFFICULTY_MODES, lineupForMode } from '../../src/ai/difficultyModes.js';
import { LUCK_LEVELS, DEFAULT_LUCK } from '../../src/utils/config.js';
import {
  PLAYER_COLOR_NAMES,
  PLAYER_COLORS_CSS,
  COLORBLIND_PLAYER_COLOR_NAMES,
  COLORBLIND_PLAYER_COLORS_CSS,
} from '../../src/renderer/constants.js';
import { THEMES } from '../../src/renderer/themes.js';
import { contrast } from '../helpers/contrast.js';
import { mockDialogs } from '../helpers/dialog.js';

mockDialogs();

let container;

function renderTitle(props = {}) {
  const { store = createGameStore(), onStart = vi.fn(), ...rest } = props;

  container = document.createElement('div');
  document.body.appendChild(container);

  act(() => {
    render(h(TitleScreen, { store, onStart, ...rest }), container);
  });

  return { store, onStart };
}

const sizeBtn = label => container.querySelector(`button[aria-label="${label} map"]`);
const playerBtn = n => container.querySelector(`button[aria-label="Play with ${n} players"]`);
const startBtn = () =>
  [...container.querySelectorAll('button')].find(b => b.textContent === 'Preview map');
const aiBtn = () =>
  [...container.querySelectorAll('button')].find(b => b.textContent === 'AI vs AI');
const modeBtn = name => container.querySelector(`button[aria-label="${name} difficulty"]`);
const luckBtn = name => container.querySelector(`button[aria-label="Luck: ${name}"]`);
const luckGroup = () => container.querySelector('[role="group"][aria-label="Your luck"]');
/** The luck row lives inside the Custom panel: open it before querying the rungs. */
const openCustom = () => act(() => modeBtn('Custom').click());
const customDialog = () => container.querySelector('dialog[aria-label="Custom game"][open]');
const applyCustom = () => act(() => customDialog().querySelector('.home-primary').click());

/*
 * Slots are labelled by player color now; `n` stays the 1-indexed player number.
 * Assumes the default palette — color-blind-mode tests query by name directly.
 */
const slotSelect = n => {
  const colorName = PLAYER_COLOR_NAMES[(n - 1) % PLAYER_COLOR_NAMES.length];
  return container.querySelector(`select[aria-label="Bot for ${colorName} player"]`);
};

const slotBadges = () => [...container.querySelectorAll('.custom-seat .tt-badge')];

/** Set a native <select> value and fire the change event Preact listens for. */
function chooseBot(playerNumber, aiId) {
  const sel = slotSelect(playerNumber);
  act(() => {
    sel.value = aiId;
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

afterEach(() => {
  if (container) {
    act(() => render(null, container));
    if (container.parentNode) document.body.removeChild(container);
    container = null;
  }
});

describe('TitleScreen', () => {
  it('renders the three map-size presets', () => {
    renderTitle();
    expect(sizeBtn('Small')).toBeTruthy();
    expect(sizeBtn('Medium')).toBeTruthy();
    expect(sizeBtn('Large')).toBeTruthy();
  });

  it.each([
    ['Small', 4],
    ['Medium', 9],
    ['Large', 15],
  ])('joins the %s map tiles along full hexagon edges', (size, count) => {
    renderTitle();
    const tiles = sizeBtn(size).querySelectorAll('polygon');
    expect(tiles).toHaveLength(count);

    // Adjacent hexagons trace the same side in opposite directions.
    const edges = new Set();
    for (const tile of tiles) {
      const points = tile.getAttribute('points').split(' ');
      expect(points).toHaveLength(6);
      const sides = points.map((point, i) => [point, points.at(i - 1)]);
      if (edges.size) expect(sides.some(([a, b]) => edges.has(`${b} ${a}`))).toBe(true);
      for (const [a, b] of sides) edges.add(`${a} ${b}`);
    }
  });

  it('defaults to the Medium preset selected', () => {
    renderTitle();
    expect(sizeBtn('Medium').getAttribute('aria-pressed')).toBe('true');
    expect(sizeBtn('Small').getAttribute('aria-pressed')).toBe('false');
    expect(sizeBtn('Large').getAttribute('aria-pressed')).toBe('false');
  });

  it('updates the selected preset when a size button is clicked', () => {
    renderTitle();
    act(() => sizeBtn('Large').click());
    expect(sizeBtn('Large').getAttribute('aria-pressed')).toBe('true');
    expect(sizeBtn('Medium').getAttribute('aria-pressed')).toBe('false');
  });

  it('recovers a removed map preset without losing the rest of the setup', () => {
    const store = createGameStore({ config: { playerCount: 4, mapSize: 'obsolete' } });
    const { onStart } = renderTitle({ store });
    expect(sizeBtn('Medium').getAttribute('aria-pressed')).toBe('true');
    act(() => startBtn().click());
    expect(onStart).toHaveBeenCalledWith(
      expect.objectContaining({ mapSize: 'medium', playerCount: 4 })
    );
  });

  it('passes the default map size to onStart via Preview map', () => {
    const { onStart } = renderTitle();
    act(() => startBtn().click());
    expect(onStart).toHaveBeenCalledWith(
      expect.objectContaining({ playerCount: 7, spectator: false, mapSize: 'medium' })
    );
  });

  it('passes the chosen map size to onStart via Preview map', () => {
    const { onStart } = renderTitle();
    act(() => sizeBtn('Small').click());
    act(() => startBtn().click());
    expect(onStart).toHaveBeenCalledWith(
      expect.objectContaining({ playerCount: 7, spectator: false, mapSize: 'small' })
    );
  });

  it('threads the chosen map size through the AI-vs-AI (spectator) path', () => {
    const { onStart } = renderTitle();
    act(() => sizeBtn('Large').click());
    act(() => aiBtn().click());
    expect(onStart).toHaveBeenCalledWith(
      expect.objectContaining({ playerCount: 7, spectator: true, mapSize: 'large' })
    );
  });

  describe('seeding from the persisted config (#180)', () => {
    it('restores the player count and map size the player last chose', () => {
      // What the store holds after a Preview map that was backed out of on the map preview.
      const store = createGameStore({
        config: {
          playerCount: 4,
          mapSize: 'large',
          difficulty: 'standard',
          aiAssignments: [null, ...Array(3).fill('ai_default')],
        },
      });
      const { onStart } = renderTitle({ store });

      expect(playerBtn(4).getAttribute('aria-pressed')).toBe('true');
      expect(playerBtn(7).getAttribute('aria-pressed')).toBe('false');
      expect(sizeBtn('Large').getAttribute('aria-pressed')).toBe('true');
      expect(sizeBtn('Medium').getAttribute('aria-pressed')).toBe('false');

      act(() => startBtn().click());
      expect(onStart).toHaveBeenCalledWith(
        expect.objectContaining({ playerCount: 4, mapSize: 'large' })
      );
    });

    it('keeps the first-launch defaults when the config carries neither', () => {
      const store = createGameStore({ config: {} });
      const { onStart } = renderTitle({ store });

      expect(playerBtn(7).getAttribute('aria-pressed')).toBe('true');
      expect(sizeBtn('Medium').getAttribute('aria-pressed')).toBe('true');

      act(() => startBtn().click());
      expect(onStart).toHaveBeenCalledWith(
        expect.objectContaining({ playerCount: 7, mapSize: 'medium' })
      );
    });
  });

  // Mount focus (#189) lands on Preview map below the
  // banner, so the message has to announce itself rather than wait to be found.
  it('renders an error banner, as an alert, when error prop is set', () => {
    renderTitle({ error: 'Map generation failed' });
    const banner = container.querySelector('[role="alert"]');
    expect(banner).toBeTruthy();
    expect(banner.textContent).toContain('Map generation failed');
  });

  describe('Custom game dialog', () => {
    it('edits a draft until Apply, preserving the previously applied lineup on close', () => {
      const { onStart } = renderTitle();
      openCustom();
      expect(modeBtn('Custom').getAttribute('aria-haspopup')).toBe('dialog');
      expect(customDialog()).toBeTruthy();
      chooseBot(2, 'ai_lookahead');
      act(() => luckBtn('Lucky').click());
      expect(modeBtn('Standard').getAttribute('aria-pressed')).toBe('true');
      applyCustom();
      expect(customDialog()).toBeNull();
      expect(modeBtn('Custom').getAttribute('aria-pressed')).toBe('true');

      openCustom();
      chooseBot(2, 'ai_strategist');
      act(() => luckBtn('Very lucky').click());
      act(() => customDialog().querySelector('[aria-label="Close Custom game"]').click());
      expect(customDialog()).toBeNull();
      expect(onStart).not.toHaveBeenCalled();
      act(() => startBtn().click());
      const [setup] = onStart.mock.calls[0];
      expect(setup).toMatchObject({ difficulty: 'custom', luck: 1 });
      expect(setup.aiAssignments[1]).toBe('ai_lookahead');
    });

    it.each(['cancel', 'click'])('discards draft edits on dialog %s', type => {
      const { onStart } = renderTitle();
      act(() => modeBtn('Easy').click());
      openCustom();
      chooseBot(2, 'ai_conqueror');
      act(() => luckBtn('Lucky').click());
      const event = new Event(type, { cancelable: true });
      act(() => customDialog().dispatchEvent(event));
      expect(customDialog()).toBeNull();
      expect(modeBtn('Easy').getAttribute('aria-pressed')).toBe('true');
      act(() => startBtn().click());
      expect(onStart).toHaveBeenCalledWith(
        expect.objectContaining({
          difficulty: 'easy',
          luck: 0,
          aiAssignments: lineupForMode('easy', 7),
        })
      );
    });

    it('fills newly added seats from the selected preset before editing it', () => {
      const store = createGameStore({
        config: { difficulty: 'hard', playerCount: 2, aiAssignments: lineupForMode('hard', 2) },
      });
      const { onStart } = renderTitle({ store });
      act(() => playerBtn(4).click());
      openCustom();
      expect(slotSelect(3).value).toBe('ai_blitz');
      expect(slotSelect(4).value).toBe('ai_survivor');
      chooseBot(2, 'ai_lookahead');
      applyCustom();
      act(() => startBtn().click());
      expect(onStart.mock.calls[0][0].aiAssignments).toEqual([
        null,
        'ai_lookahead',
        'ai_blitz',
        'ai_survivor',
      ]);
      expect(DIFFICULTY_MODES.hard.lineup[1]).toBe('ai_conqueror');
    });
  });

  describe('per-slot bot picker', () => {
    it('hides the slot controls until the Custom difficulty is selected (#167)', () => {
      renderTitle();
      expect(slotSelect(2)).toBeNull();
      openCustom();
      expect(slotSelect(2)).not.toBeNull();
    });

    it('shows one bot dropdown per AI slot, with slot 0 marked as the human', () => {
      renderTitle();
      openCustom();
      // 7 players → slot 0 is "You", slots 1..6 are dropdowns.
      expect(container.querySelectorAll('select')).toHaveLength(6);
      expect(container.textContent).toContain('You (human)');
    });

    it('labels each slot with its in-game color name and a swatch', () => {
      renderTitle();
      openCustom();
      // Default palette names for the first slots (human slot 0 + AI slots).
      expect(container.textContent).toContain('Lavender'); // slot 0
      expect(container.textContent).toContain('Coral'); // slot 1
      expect(container.textContent).toContain('Amber'); // slot 2
      // One swatch per visible slot (7 players → 7 swatches).
      expect(slotBadges()).toHaveLength(7);
      // Swatch fill matches the in-game player palette, by slot index.
      expect(slotBadges()[0].style.getPropertyValue('--seat')).toBe(PLAYER_COLORS_CSS[0]);
    });

    it('resizes the slot list when the player count changes', () => {
      renderTitle();
      openCustom();
      expect(container.querySelectorAll('select')).toHaveLength(6);
      applyCustom();
      act(() => playerBtn(3).click());
      openCustom();
      // 3 players → slot 0 human + 2 dropdowns.
      expect(container.querySelectorAll('select')).toHaveLength(2);
    });

    it('always sends a human (null) slot 0 and a concrete bot for every AI slot', () => {
      const { onStart } = renderTitle();
      act(() => startBtn().click());
      const { aiAssignments } = onStart.mock.calls[0][0];
      expect(aiAssignments).toHaveLength(7);
      expect(aiAssignments[0]).toBeNull();
      expect(aiAssignments.slice(1).every(id => typeof id === 'string')).toBe(true);
    });

    it('threads chosen bots — including duplicates — into onStart', () => {
      const { onStart } = renderTitle();
      openCustom();
      chooseBot(2, 'ai_strategist');
      chooseBot(3, 'ai_strategist');
      applyCustom();
      act(() => startBtn().click());
      const { aiAssignments } = onStart.mock.calls[0][0];
      expect(aiAssignments[0]).toBeNull();
      expect(aiAssignments[1]).toBe('ai_strategist');
      expect(aiAssignments[2]).toBe('ai_strategist');
    });

    it('carries the chosen lineup through the AI-vs-AI path too', () => {
      const { onStart } = renderTitle();
      openCustom();
      chooseBot(2, 'ai_lookahead');
      applyCustom();
      act(() => aiBtn().click());
      const { spectator, aiAssignments } = onStart.mock.calls[0][0];
      expect(spectator).toBe(true);
      expect(aiAssignments[1]).toBe('ai_lookahead');
    });

    it('groups bots into Self-Play, General, then Community sections (in that order)', () => {
      renderTitle();
      openCustom();
      const select = slotSelect(2);

      // The learned personas lead, then the hand-written heuristics, then community bots.
      const groups = [...select.querySelectorAll('optgroup')].map(g => g.label);
      expect(groups).toEqual(['Self-Play', 'General', 'Community']);

      // Self-Play holds exactly the neural personas.
      const selfPlay = select.querySelector('optgroup[label="Self-Play"]');
      expect([...selfPlay.querySelectorAll('option')].map(o => o.textContent)).toEqual([
        'Conqueror',
        'Blitz',
        'Survivor',
      ]);

      // General holds exactly the picker-visible heuristics, strongest-first,
      // with the #167 revived weak bots (Easy-mode ingredients) at the bottom.
      // Expectimax must not render — it stays trimmed everywhere.
      const general = select.querySelector('optgroup[label="General"]');
      const genValues = [...general.querySelectorAll('option')].map(o => o.value);
      expect(genValues).toEqual([
        'ai_lookahead',
        'ai_strategist',
        'ai_adaptive',
        'ai_default',
        'ai_defensive',
        'ai_example',
      ]);

      // Community option values are namespaced so the controller can route them.
      const community = select.querySelector('optgroup[label="Community"]');
      const values = [...community.querySelectorAll('option')].map(o => o.value);
      expect(values).toContain('community:bigintersmind/connector');
      expect(values.every(v => v.startsWith('community:'))).toBe(true);
    });

    it('threads a chosen community bot (namespaced id) into onStart', () => {
      const { onStart } = renderTitle();
      openCustom();
      chooseBot(2, 'community:bigintersmind/connector');
      applyCustom();
      act(() => startBtn().click());
      const { aiAssignments } = onStart.mock.calls[0][0];
      expect(aiAssignments[1]).toBe('community:bigintersmind/connector');
    });
  });

  describe('difficulty modes (#167)', () => {
    it('renders Easy, Standard, Hard, Custom with Standard pre-selected', () => {
      renderTitle();
      for (const name of ['Easy', 'Standard', 'Hard', 'Custom']) {
        expect(modeBtn(name)).not.toBeNull();
      }
      expect(modeBtn('Standard').getAttribute('aria-pressed')).toBe('true');
      expect(modeBtn('Easy').getAttribute('aria-pressed')).toBe('false');
    });

    it('threads the default Standard mode and all-Default lineup into onStart', () => {
      const { onStart } = renderTitle();
      act(() => startBtn().click());
      expect(onStart).toHaveBeenCalledWith(
        expect.objectContaining({
          difficulty: 'standard',
          aiAssignments: [null, ...Array(6).fill('ai_default')], // default 7 players
        })
      );
    });

    it('replaces the lineup when a preset is clicked (Easy, sliced to 7)', () => {
      const { onStart } = renderTitle();
      act(() => modeBtn('Easy').click());
      expect(modeBtn('Easy').getAttribute('aria-pressed')).toBe('true');
      act(() => startBtn().click());
      expect(onStart).toHaveBeenCalledWith(
        expect.objectContaining({
          difficulty: 'easy',
          aiAssignments: lineupForMode('easy', 7),
        })
      );
    });

    it('seeds Custom from the last-selected preset (Hard → Custom)', () => {
      renderTitle();
      act(() => modeBtn('Hard').click());
      openCustom();
      // Slot 1 (player 2) shows Hard's first opponent, ready to tweak.
      expect(slotSelect(2).value).toBe('ai_conqueror');
      expect(slotSelect(3).value).toBe('ai_blitz');
    });

    it('sends hand-edited lineups as custom difficulty', () => {
      const { onStart } = renderTitle();
      openCustom();
      chooseBot(2, 'ai_lookahead');
      applyCustom();
      act(() => startBtn().click());
      expect(onStart).toHaveBeenCalledWith(expect.objectContaining({ difficulty: 'custom' }));
      expect(onStart.mock.calls[0][0].aiAssignments[1]).toBe('ai_lookahead');
    });

    it('threads difficulty through the AI-vs-AI path too', () => {
      const { onStart } = renderTitle();
      act(() => modeBtn('Hard').click());
      act(() => aiBtn().click());
      expect(onStart).toHaveBeenCalledWith(
        expect.objectContaining({
          difficulty: 'hard',
          spectator: true,
          // Slot 0 stays null even as a spectator — the controller fills it.
          aiAssignments: lineupForMode('hard', 7),
        })
      );
    });

    it('sends the full 8-slot Hard lineup for an 8-player game', () => {
      // Guards the playerCount → lineupForMode wiring: a stale 7-slot lineup
      // here would give player 7 a null slot — a phantom second human.
      const { onStart } = renderTitle();
      act(() => playerBtn(8).click());
      act(() => modeBtn('Hard').click());
      act(() => startBtn().click());
      expect(onStart).toHaveBeenCalledWith(
        expect.objectContaining({
          difficulty: 'hard',
          aiAssignments: lineupForMode('hard', 8),
        })
      );
    });

    it('slices a preset down to a 2-player game (Easy → its gentlest opponent)', () => {
      const { onStart } = renderTitle();
      act(() => playerBtn(2).click());
      act(() => modeBtn('Easy').click());
      act(() => startBtn().click());
      expect(onStart).toHaveBeenCalledWith(
        expect.objectContaining({ difficulty: 'easy', aiAssignments: [null, 'ai_example'] })
      );
    });

    it('discards hand edits when a preset is clicked (Custom → edit → Easy → Custom)', () => {
      renderTitle();
      openCustom();
      chooseBot(2, 'ai_lookahead');
      applyCustom();
      act(() => modeBtn('Easy').click());
      openCustom();
      // Re-entering Custom seeds from the pressed preset, not the stale edit.
      expect(slotSelect(2).value).toBe('ai_example');
    });

    it('derives a preset lineup even when the store holds a truncated one (#167)', () => {
      // A finished 3-player game persists a 3-slot lineup; a fresh 7-player
      // Preview map on the still-pressed preset must send the full preset slice,
      // not the truncated array padded with defaults under the same label.
      const store = createGameStore({
        config: {
          playerCount: 3,
          mapSize: 'medium',
          difficulty: 'hard',
          aiAssignments: [null, 'ai_conqueror', 'ai_blitz'],
        },
      });
      const { onStart } = renderTitle({ store });
      expect(modeBtn('Hard').getAttribute('aria-pressed')).toBe('true');
      // The count now seeds from the store (#180), so bump it back up by hand.
      act(() => playerBtn(7).click());
      act(() => startBtn().click());
      expect(onStart).toHaveBeenCalledWith(
        expect.objectContaining({
          difficulty: 'hard',
          aiAssignments: lineupForMode('hard', 7),
        })
      );
    });

    it("restores the lineup on demand when the store persisted difficulty 'custom'", () => {
      const store = createGameStore({
        config: {
          playerCount: 7,
          mapSize: 'medium',
          difficulty: 'custom',
          aiAssignments: [null, 'ai_conqueror', 'ai_blitz'],
        },
      });
      renderTitle({ store });
      expect(modeBtn('Custom').getAttribute('aria-pressed')).toBe('true');
      expect(customDialog()).toBeNull();
      openCustom();
      expect(slotSelect(2).value).toBe('ai_conqueror');
    });

    it('pads Custom slots beyond a truncated store lineup with ai_default', () => {
      // A previous 3-player Custom game persisted a 3-slot lineup; a fresh
      // 7-player Preview map in Custom must pad the unseeded slots, never send
      // undefined entries (each would read as another human seat).
      const store = createGameStore({
        config: {
          playerCount: 3,
          mapSize: 'medium',
          difficulty: 'custom',
          aiAssignments: [null, 'ai_conqueror', 'ai_blitz'],
        },
      });
      const { onStart } = renderTitle({ store });
      // The count now seeds from the store (#180), so bump it back up by hand.
      act(() => playerBtn(7).click());
      act(() => startBtn().click());
      expect(onStart).toHaveBeenCalledWith(
        expect.objectContaining({
          difficulty: 'custom',
          aiAssignments: [null, 'ai_conqueror', 'ai_blitz', ...Array(4).fill('ai_default')],
        })
      );
    });
  });

  describe('your luck (#179)', () => {
    // Presets always mean fair dice, so the rung is only offered under Custom.
    it('is absent for every preset and appears inside the Custom panel', () => {
      renderTitle();
      Object.values(DIFFICULTY_MODES).forEach(mode => {
        act(() => modeBtn(mode.name).click());
        expect(luckGroup()).toBeNull();
      });

      openCustom();
      expect(luckGroup()).not.toBeNull();
      expect(customDialog().contains(luckGroup())).toBe(true);
      expect(customDialog().contains(slotSelect(2))).toBe(true);
      expect(luckGroup().previousElementSibling.textContent).toBe('Your luck');
    });

    // Derived from the ladder, so a new rung is covered without editing this test.
    it('renders every rung on the ladder, with exactly one pressed', () => {
      renderTitle();
      openCustom();
      const buttons = LUCK_LEVELS.map(level => luckBtn(level.name));
      expect(buttons.every(Boolean)).toBe(true);
      expect(buttons.filter(b => b.getAttribute('aria-pressed') === 'true')).toHaveLength(1);
      // ...and on first launch it is the default rung.
      const pressed = LUCK_LEVELS.find(
        level => luckBtn(level.name).getAttribute('aria-pressed') === 'true'
      );
      expect(pressed.id).toBe(DEFAULT_LUCK);
    });

    it("shows the selected rung's explanation, and swaps it on selection", () => {
      renderTitle();
      openCustom();
      const blurbOf = id => LUCK_LEVELS.find(level => level.id === id).blurb;

      expect(container.textContent).toContain(blurbOf(0));
      expect(container.textContent).not.toContain(blurbOf(1));

      act(() => luckBtn('Lucky').click());

      expect(luckBtn('Lucky').getAttribute('aria-pressed')).toBe('true');
      expect(luckBtn('Normal').getAttribute('aria-pressed')).toBe('false');
      // Visible copy, not a hover-only title: a touch device has no hover.
      expect(container.textContent).toContain(blurbOf(1));
      expect(container.textContent).not.toContain(blurbOf(0));
    });

    it('describes the row for screen readers via the caption', () => {
      renderTitle();
      openCustom();
      const group = luckGroup();
      const describedBy = group.getAttribute('aria-describedby');
      expect(container.querySelector(`#${describedBy}`).textContent).toBe(
        LUCK_LEVELS.find(level => level.id === 0).blurb
      );
    });

    it('threads the default (Normal) rung into onStart for a preset', () => {
      const { onStart } = renderTitle();
      act(() => startBtn().click());
      expect(onStart).toHaveBeenCalledWith(expect.objectContaining({ luck: 0 }));
    });

    it('threads the chosen rung into onStart via Preview map', () => {
      const { onStart } = renderTitle();
      openCustom();
      act(() => luckBtn('Very lucky').click());
      applyCustom();
      act(() => startBtn().click());
      expect(onStart).toHaveBeenCalledWith(
        expect.objectContaining({ luck: 2, difficulty: 'custom', spectator: false })
      );
    });

    it('threads the chosen rung through the AI-vs-AI (spectator) path too', () => {
      // The controller drops the handicap for a spectator game; the payload
      // still carries the rung so the store remembers the player's choice.
      const { onStart } = renderTitle();
      openCustom();
      act(() => luckBtn('Lucky').click());
      applyCustom();
      act(() => aiBtn().click());
      expect(onStart).toHaveBeenCalledWith(expect.objectContaining({ luck: 1, spectator: true }));
    });

    /*
     * A preset's label has to be the whole truth about the game it starts: a
     * rung picked under Custom must not ride along invisibly into Hard. So a
     * preset click resets it, exactly as it replaces the hand-edited lineup —
     * and coming back to Custom starts from Normal, not the stale rung.
     */
    it('resets to Normal when a preset is picked, and stays reset on return to Custom', () => {
      const { onStart } = renderTitle();
      openCustom();
      act(() => luckBtn('Very lucky').click());
      applyCustom();

      act(() => modeBtn('Hard').click());
      expect(luckGroup()).toBeNull();
      act(() => startBtn().click());
      expect(onStart).toHaveBeenLastCalledWith(
        expect.objectContaining({ luck: 0, difficulty: 'hard' })
      );

      openCustom();
      expect(luckBtn('Normal').getAttribute('aria-pressed')).toBe('true');
      expect(luckBtn('Very lucky').getAttribute('aria-pressed')).toBe('false');
    });

    it('re-clicking Custom keeps the chosen rung — only a preset resets it', () => {
      renderTitle();
      openCustom();
      act(() => luckBtn('Lucky').click());
      applyCustom();
      openCustom();
      expect(luckBtn('Lucky').getAttribute('aria-pressed')).toBe('true');
    });

    it('picking a rung leaves the lineup axis alone', () => {
      const { onStart } = renderTitle();
      openCustom();
      chooseBot(2, 'ai_lookahead');
      act(() => luckBtn('Very lucky').click());

      expect(slotSelect(2).value).toBe('ai_lookahead');
      applyCustom();
      expect(modeBtn('Custom').getAttribute('aria-pressed')).toBe('true');
      act(() => startBtn().click());
      const payload = onStart.mock.calls[0][0];
      expect(payload).toMatchObject({ luck: 2, difficulty: 'custom' });
      expect(payload.aiAssignments[1]).toBe('ai_lookahead');
    });

    it('seeds the rung from a persisted Custom config (#180 round-trip)', () => {
      const store = createGameStore({
        config: { playerCount: 4, mapSize: 'medium', difficulty: 'custom', luck: 2 },
      });
      const { onStart } = renderTitle({ store });

      expect(container.querySelector('#home-modes-hint').textContent).toBe('Very lucky');
      openCustom();
      expect(luckBtn('Very lucky').getAttribute('aria-pressed')).toBe('true');
      expect(luckBtn('Normal').getAttribute('aria-pressed')).toBe('false');

      applyCustom();
      act(() => startBtn().click());
      expect(onStart).toHaveBeenCalledWith(expect.objectContaining({ luck: 2 }));
    });

    /*
     * A stored rung under a preset has no row to show it (only Custom renders
     * one), so honouring it would start a handicapped game behind a label that
     * promises fair dice. It is dropped, not carried.
     */
    it('ignores a persisted rung when the persisted difficulty is a preset, naming it', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const store = createGameStore({
        config: { playerCount: 4, mapSize: 'medium', difficulty: 'hard', luck: 2 },
      });
      const { onStart } = renderTitle({ store });
      expect(luckGroup()).toBeNull();
      // The controller never stores that pair, so a drop means some new writer
      // of config.luck forgot the rule — say so, like the off-ladder case.
      expect(warnSpy).toHaveBeenCalledWith(expect.stringMatching(/2.*"hard"/));

      act(() => startBtn().click());
      expect(onStart).toHaveBeenCalledWith(expect.objectContaining({ luck: 0 }));

      openCustom();
      expect(luckBtn('Normal').getAttribute('aria-pressed')).toBe('true');
      warnSpy.mockRestore();
    });

    // A stored Normal under a preset is the ordinary case — nothing to report.
    it('does not warn about a persisted Normal rung under a preset', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      renderTitle({ store: createGameStore({ config: { difficulty: 'hard', luck: 0 } }) });
      expect(warnSpy).not.toHaveBeenCalled();
      warnSpy.mockRestore();
    });

    it('announces the applied luck and the return to fair dice on the Difficulty row', () => {
      renderTitle();
      const hint = container.querySelector('#home-modes-hint');
      expect(hint.getAttribute('aria-live')).toBe('polite');
      expect(modeBtn('Hard').closest('[role="group"]').getAttribute('aria-describedby')).toBe(
        hint.id
      );
      expect(hint.textContent).toBe('Fair dice');

      openCustom();
      act(() => luckBtn('Lucky').click());
      expect(hint.textContent).toBe('Fair dice');
      applyCustom();
      expect(hint.textContent).toBe('Lucky');

      act(() => modeBtn('Hard').click());
      expect(container.querySelector('#home-modes-hint')).toBe(hint);
      expect(hint.textContent).toBe('Fair dice');
    });

    it('falls back to Normal when the config carries no rung', () => {
      const { onStart } = renderTitle({ store: createGameStore({ config: {} }) });
      openCustom();
      expect(luckBtn('Normal').getAttribute('aria-pressed')).toBe('true');
      applyCustom();
      act(() => startBtn().click());
      expect(onStart).toHaveBeenCalledWith(expect.objectContaining({ luck: 0 }));
    });

    /*
     * A stored rung that is no longer on the ladder would render a row with
     * nothing pressed and no blurb, and Preview map would hand the controller a value
     * luckToHandicap throws on. Fall back to Normal, and say which value was
     * discarded — a stale rung is a bug worth seeing.
     */
    it('discards an off-ladder stored rung, naming it', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const { onStart } = renderTitle({
        store: createGameStore({ config: { difficulty: 'custom', luck: 5 } }),
      });
      openCustom();

      expect(luckBtn('Normal').getAttribute('aria-pressed')).toBe('true');
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('5'));

      applyCustom();
      act(() => startBtn().click());
      expect(onStart).toHaveBeenCalledWith(expect.objectContaining({ luck: DEFAULT_LUCK }));
      warnSpy.mockRestore();
    });

    it('puts luck first, then the bot slots and Apply, in reading order', () => {
      renderTitle();
      openCustom();
      const follows = (a, b) => a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING;
      expect(follows(luckGroup(), slotSelect(2))).toBeTruthy();
      expect(follows(slotSelect(7), customDialog().querySelector('.home-primary'))).toBeTruthy();
    });

    // The group's aria-describedby is only announced on entry; the live region
    // is what speaks the new meaning when the rung changes under the cursor.
    it('announces the blurb change politely', () => {
      renderTitle();
      openCustom();
      expect(container.querySelector('#dw-luck-blurb').getAttribute('aria-live')).toBe('polite');
    });
  });

  describe('color-blind mode', () => {
    const cbStore = () => createGameStore({ preferences: { colorBlindMode: true } });

    it('labels slots with the Wong palette names when color-blind mode is on', () => {
      renderTitle({ store: cbStore() });
      openCustom();
      // index 0 → 'Blue' (Wong) instead of 'Lavender' (default).
      expect(container.textContent).toContain('Blue');
      expect(container.textContent).not.toContain('Lavender');
    });

    it('keys the slot dropdown aria-label off the color-blind color name', () => {
      renderTitle({ store: cbStore() });
      openCustom();
      // index 2 → 'Teal' (Wong) instead of 'Amber' (default).
      expect(container.querySelector('select[aria-label="Bot for Teal player"]')).toBeTruthy();
      expect(container.querySelector('select[aria-label="Bot for Amber player"]')).toBeNull();
    });

    it('paints the swatches from the Wong palette in color-blind mode', () => {
      renderTitle({ store: cbStore() });
      openCustom();
      expect(slotBadges()[0].style.getPropertyValue('--seat')).toBe(
        COLORBLIND_PLAYER_COLORS_CSS[0]
      );
    });

    it('updates slot labels reactively when color-blind mode is toggled', () => {
      const { store } = renderTitle();
      openCustom();
      // Default palette initially: slot 2 is 'Amber'.
      expect(container.querySelector('select[aria-label="Bot for Amber player"]')).toBeTruthy();
      // Flip the preference; the panel re-renders from the store subscription.
      act(() =>
        store.setState({ preferences: { ...store.getState().preferences, colorBlindMode: true } })
      );
      expect(container.querySelector('select[aria-label="Bot for Teal player"]')).toBeTruthy();
      expect(container.querySelector('select[aria-label="Bot for Amber player"]')).toBeNull();
    });
  });

  /*
   * -----------------------------------------------------------------------
   * Landing-page hierarchy (#182)
   * -----------------------------------------------------------------------
   */

  describe('happy-path hierarchy (#182)', () => {
    const footerNav = () => container.querySelector('nav[aria-label="More game modes"]');
    const footLinks = () => [...container.querySelectorAll('.dw-footlink')];

    it('makes Preview map the primary action and keeps AI vs AI in the footer', () => {
      renderTitle();
      expect([...container.querySelectorAll('.home-primary')]).toEqual([startBtn()]);
      expect(aiBtn().closest('footer')).toBeTruthy();
      expect(startBtn().closest('section').querySelector('h2').textContent).toBe('New game');
    });

    // The bare label doesn't say what the link does; the aria-label spells it
    // out and opens with the visible text, so label-in-name (WCAG 2.5.3) holds.
    it('spells out AI vs AI in an aria-label that starts with the visible text', () => {
      renderTitle();
      expect(aiBtn().getAttribute('aria-label')).toMatch(/^AI vs AI/);
    });

    it('describes the current player count and map limit as the choices change', () => {
      renderTitle();
      const hintFor = button =>
        document.getElementById(button.closest('[role="group"]').getAttribute('aria-describedby'));
      const players = hintFor(playerBtn(2));
      const mapSize = hintFor(sizeBtn('Small'));
      expect(players.textContent).toBe('You + 6 bots');
      expect(mapSize.textContent).toBe('Up to 32 territories');
      act(() => playerBtn(2).click());
      act(() => sizeBtn('Small').click());
      expect(players.textContent).toBe('You + 1 bot');
      expect(mapSize.textContent).toBe('Up to 20 territories');
      act(() => sizeBtn('Large').click());
      expect(mapSize.textContent).toBe('Up to 48 territories');
    });

    it('labels every group and gives each a single active choice', () => {
      renderTitle();
      const groups = [...container.querySelectorAll('[role="group"]')];
      expect(groups.map(group => group.getAttribute('aria-label'))).toEqual([
        'Players',
        'Map size',
        'Difficulty',
      ]);
      for (const group of groups) {
        expect(group.previousElementSibling.querySelector('b').textContent).toBe(
          group.getAttribute('aria-label')
        );
        expect(group.querySelectorAll('[aria-pressed="true"]')).toHaveLength(1);
      }
    });

    it('offers Arena, Tournament and Leaderboard in a footer row, in rail order', () => {
      renderTitle({ onNavigate: vi.fn() });
      expect(footerNav()).toBeTruthy();
      expect(footLinks().map(b => b.textContent)).toEqual(['Arena', 'Tournament', 'Leaderboard']);
    });

    it('routes footer taps through onNavigate with the screen id', () => {
      const onNavigate = vi.fn();
      renderTitle({ onNavigate });
      footLinks().forEach(link => act(() => link.click()));
      expect(onNavigate.mock.calls.map(c => c[0])).toEqual([
        'arena',
        'tournament',
        'onlineLeaderboard',
      ]);
    });

    // The scan path IS the tab path: every setup control and Preview map come
    // before the bot-author screens, which sit in the page footer.
    it('places the footer row after Preview map, in the page footer', () => {
      renderTitle({ onNavigate: vi.fn() });
      const first = footLinks()[0];
      expect(
        startBtn().compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy();
      expect(
        aiBtn().compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy();
      expect(footerNav().closest('footer')).toBeTruthy();
    });

    it('keeps AI vs AI available in an isolated render with no onNavigate', () => {
      renderTitle();
      expect(footerNav()).toBeNull();
      expect(aiBtn().closest('footer')).toBeTruthy();
    });

    // The original game's copyright line (and the repo link that rode it,
    // #183) is gone from the landing page: the source is credited in the
    // repository and the settings panel carries the "Source on GitHub" link,
    // so the footer ends on the link row alone.
    it('carries no copyright line or outbound links in the footer', () => {
      renderTitle({ onNavigate: vi.fn() });
      expect(container.textContent).not.toMatch(/Copyright|GAMEDESIGN/);
      expect(container.querySelector('footer a')).toBeNull();
      expect(container.querySelectorAll('a')).toHaveLength(0);
    });
  });

  describe('how to play link', () => {
    const rulesBtn = () => container.querySelector('button[aria-label="How to play"]');

    it('reports its clicks and starts nothing', () => {
      const onRules = vi.fn();
      const { onStart } = renderTitle({ onRules });

      const button = rulesBtn();
      expect(button.textContent.trim()).toBe('How to play');
      // Opens with the visible text, so label-in-name (WCAG 2.5.3) holds.
      expect(button.getAttribute('aria-label')).toMatch(/^How to play/);
      expect(button.closest('header')).toBeTruthy();

      act(() => button.click());
      expect(onRules).toHaveBeenCalledTimes(1);
      expect(onStart).not.toHaveBeenCalled();
    });

    it('leaves Preview map the only primary control', () => {
      renderTitle({ onRules: vi.fn() });
      expect([...container.querySelectorAll('.home-primary')].map(b => b.textContent)).toEqual([
        'Preview map',
      ]);
    });

    it('is left out of an isolated render with no onRules', () => {
      renderTitle();
      expect(rulesBtn()).toBeNull();
    });
  });

  /*
   * #189: every route back to the title unmounts the control the player just
   * activated (map preview's BACK, game over's HOME, quit-to-title, the
   * rail's Battle tab), so this screen has to pick focus back up or it drops
   * to <body>.
   */
  describe('route-change focus (#189)', () => {
    it('moves focus onto Preview map when it mounts', () => {
      renderTitle();
      expect(document.activeElement).toBe(startBtn());
    });

    // Mount only: setup happens entirely inside a mounted TitleScreen, so a
    // preset click must not yank focus off the control the player is using.
    it('leaves focus alone once the player is choosing a setup', () => {
      renderTitle();
      const easy = modeBtn('Easy');
      easy.focus();
      expect(document.activeElement).toBe(easy);

      act(() => easy.click());
      // The click really changed the lineup (Standard is the default), so this
      // re-render is one a badly-keyed effect could misfire on — not a no-op.
      expect(modeBtn('Easy').getAttribute('aria-pressed')).toBe('true');
      expect(document.activeElement).toBe(modeBtn('Easy'));
    });
  });
});

/** Heading navigation should start with the game before the setup and daily tile. */
describe('heading hierarchy (#211)', () => {
  it('carries one visually hidden h1 naming the game', () => {
    renderTitle();
    const headings = [...container.querySelectorAll('h1')];
    expect(headings).toHaveLength(1);
    expect(headings[0].textContent).toBe('Dice Wars');
    expect(headings[0].className).toContain('sr-only');
  });

  it('leaves the daily card an h2 under it', () => {
    renderTitle({ onDaily: vi.fn() });
    expect(container.querySelector('h1').textContent).toBe('Dice Wars');
    expect([...container.querySelectorAll('h2')].map(heading => heading.textContent)).toEqual([
      'New game',
      'Daily Conquest',
    ]);
  });
});

describe('player color palettes', () => {
  it('keeps the color-name arrays index-aligned with their palettes', () => {
    expect(PLAYER_COLOR_NAMES).toHaveLength(PLAYER_COLORS_CSS.length);
    expect(COLORBLIND_PLAYER_COLOR_NAMES).toHaveLength(COLORBLIND_PLAYER_COLORS_CSS.length);
  });
});

describe('slot swatch hairline (#220)', () => {
  /*
   * Same hairline as the HUD chips, retired for the same reason: a fixed 30%
   * white vanished against the light theme's pale panel (1.04:1). Decoration
   * around the seat color rather than a control, so it answers to being visible
   * in both themes.
   */
  it('draws the swatch hairline in the border token', () => {
    renderTitle();
    openCustom();
    expect(slotBadges()[0].querySelector('svg')).toBeTruthy();
    const css = readFileSync('src/ui/home.css', 'utf8');
    expect(css).toMatch(
      /\.custom-seat \.tt-badge\s*\{[^}]*border: 1px solid var\(--ui-border-strong\)/
    );
  });

  it.each(['dark', 'light'])('leaves the %s hairline visible against the panel', name => {
    const theme = THEMES[name];
    for (const panel of [theme.uiTableSurface, theme.uiTableBase]) {
      expect(contrast(theme.uiBorderStrong, panel)).toBeGreaterThan(2);
    }
  });
});
