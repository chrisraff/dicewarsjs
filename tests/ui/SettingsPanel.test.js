// @vitest-environment jsdom
/**
 * SettingsPanel tests
 */

import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { SettingsPanel } from '../../src/ui/SettingsPanel.jsx';
import { createGameStore } from '../../src/store/GameStore.js';
import { ErrorBoundary } from '../../src/ui/ErrorBoundary.jsx';
import { REPO_URL } from '../../src/ui/menuChrome.jsx';

/*
 * ---------------------------------------------------------------------------
 * Helpers
 * ---------------------------------------------------------------------------
 */

function createMockPreferencesManager(initial = {}) {
  const prefs = {
    theme: 'dark',
    colorBlindMode: false,
    diceDisplayMode: 'dice',
    animationSpeed: 1,
    reducedMotion: 'system',
    muted: false,
    boardHints: 'on',
    showConnections: 'on',
    ...initial,
  };
  return {
    set: vi.fn((key, value) => {
      prefs[key] = value;
    }),
    get: vi.fn(key => prefs[key]),
    getAll: vi.fn(() => ({ ...prefs })),
  };
}

let container;

function renderPanel(storeOverrides = {}, prefsOverrides = {}) {
  const store = createGameStore({
    preferences: {
      theme: 'dark',
      colorBlindMode: false,
      diceDisplayMode: 'dice',
      animationSpeed: 1,
      reducedMotion: 'system',
      muted: false,
      boardHints: 'on',
      showConnections: 'on',
      ...prefsOverrides,
    },
    ...storeOverrides,
  });

  const pm = createMockPreferencesManager(prefsOverrides);

  container = document.createElement('div');
  document.body.appendChild(container);

  act(() => {
    render(h(SettingsPanel, { store, preferencesManager: pm }), container);
  });

  return { store, pm };
}

afterEach(() => {
  if (container) {
    act(() => {
      render(null, container);
    });
    if (container.parentNode) {
      document.body.removeChild(container);
    }
    container = null;
  }
});

/** Find the option button with the given visible label inside a named group. */
function optionIn(groupLabel, optionLabel) {
  const group = container.querySelector(`[role="group"][aria-label="${groupLabel}"]`);
  if (!group) return null;
  return Array.from(group.querySelectorAll('button')).find(
    b => b.lastChild.textContent === optionLabel
  );
}

/*
 * ---------------------------------------------------------------------------
 * Tests
 * ---------------------------------------------------------------------------
 */

describe('SettingsPanel', () => {
  /*
   * -----------------------------------------------------------------------
   * Rendering
   * -----------------------------------------------------------------------
   */

  it('renders the Settings button', () => {
    renderPanel();
    const btn = container.querySelector('button[aria-label="Settings"]');
    expect(btn).toBeTruthy();
    expect(btn.getAttribute('aria-expanded')).toBe('false');

    // The sliders icon is decorative, the trigger has its own accessible name.
    const svg = btn.querySelector('svg');
    expect(svg).toBeTruthy();
    expect(svg.getAttribute('aria-hidden')).toBe('true');
  });

  it('opens panel on Settings click', () => {
    renderPanel();
    const btn = container.querySelector('button[aria-label="Settings"]');

    act(() => btn.click());

    expect(btn.getAttribute('aria-expanded')).toBe('true');
    expect(container.textContent).toContain('Settings');
  });

  it('closes panel on a second Settings click', () => {
    renderPanel();
    const btn = container.querySelector('button[aria-label="Settings"]');

    act(() => btn.click()); // open
    act(() => btn.click()); // close

    expect(btn.getAttribute('aria-expanded')).toBe('false');
    expect(container.textContent).not.toContain('Settings');
  });

  /*
   * -----------------------------------------------------------------------
   * The store flag (#211 item 8)
   * -----------------------------------------------------------------------
   * `settingsOpen` IS the open state, not a mirror of one, and this panel is its
   * only writer in production. KeyboardController reads it to stand the board's
   * keys down while the dropdown is up; that side is pinned in its own tests.
   */

  it('keeps its open state in the store, on every way in and out', () => {
    const { store } = renderPanel();
    const trigger = container.querySelector('button[aria-label="Settings"]');
    expect(store.getState().settingsOpen).toBe(false);

    act(() => trigger.click());
    expect(store.getState().settingsOpen).toBe(true);

    act(() => trigger.click());
    expect(store.getState().settingsOpen).toBe(false);

    act(() => trigger.click());
    act(() => {
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      );
    });
    expect(store.getState().settingsOpen).toBe(false);

    act(() => trigger.click());
    const outside = document.createElement('div');
    document.body.appendChild(outside);
    try {
      act(() => {
        outside.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      });
    } finally {
      document.body.removeChild(outside);
    }
    expect(store.getState().settingsOpen).toBe(false);
  });

  // The direction of ownership: the store drives the panel, so a component-local
  // state with an effect mirroring it outward would render this one closed.
  it('renders open when the flag is written from outside', () => {
    const { store } = renderPanel();
    const trigger = container.querySelector('button[aria-label="Settings"]');

    act(() => store.setState({ settingsOpen: true }));

    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(container.textContent).toContain('Settings');
  });

  /*
   * The flag cannot outlive the panel. Its own Escape and click-outside always
   * clear it while the panel is alive; this is the other case — the panel gone
   * with the flag still true, which is what the ErrorBoundary App wraps it in
   * does to a panel whose render threw. With nothing left to write the flag,
   * the board's arrows, E and Escape would stay suspended for the session, and
   * since enemy territories are reachable only by the arrows, that is a game
   * nobody can win by keyboard — not a lost shortcut.
   */
  it('drops the flag when it unmounts while open', () => {
    const { store } = renderPanel();
    act(() => container.querySelector('button[aria-label="Settings"]').click());
    expect(store.getState().settingsOpen).toBe(true);

    act(() => render(null, container));

    expect(store.getState().settingsOpen).toBe(false);
  });

  it('takes the flag down with it when its render throws inside the ErrorBoundary', () => {
    const store = createGameStore({ preferences: { theme: 'dark', boardHints: 'on' } });
    const pm = createMockPreferencesManager();
    container = document.createElement('div');
    document.body.appendChild(container);
    act(() => {
      render(
        h(ErrorBoundary, null, h(SettingsPanel, { store, preferencesManager: pm })),
        container
      );
    });
    act(() => container.querySelector('button[aria-label="Settings"]').click());
    expect(store.getState().settingsOpen).toBe(true);

    // A preferences object the panel cannot read: its next render throws, the
    // boundary swaps in its fallback, and the panel — flag and all — is gone.
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      act(() => {
        store.setState({
          preferences: {
            get theme() {
              throw new Error('preferences unreadable');
            },
          },
        });
      });
    } finally {
      consoleError.mockRestore();
    }

    expect(container.querySelector('button[aria-label="Settings"]')).toBeNull();
    expect(store.getState().settingsOpen).toBe(false);
  });

  /*
   * -----------------------------------------------------------------------
   * Theme
   * -----------------------------------------------------------------------
   */

  it('switches to the light theme when selecting Light', () => {
    const { pm } = renderPanel();
    const trigger = container.querySelector('button[aria-label="Settings"]');
    act(() => trigger.click());

    const darkBtn = optionIn('Theme', 'Dark');
    const lightBtn = optionIn('Theme', 'Light');
    expect(darkBtn.getAttribute('aria-pressed')).toBe('true');
    expect(lightBtn.getAttribute('aria-pressed')).toBe('false');

    act(() => lightBtn.click());

    expect(pm.set).toHaveBeenCalledWith('theme', 'light');
  });

  /*
   * -----------------------------------------------------------------------
   * Color-blind mode
   * -----------------------------------------------------------------------
   */

  it('shows Off pressed by default and enables color-blind mode when selecting On', () => {
    const { pm } = renderPanel();
    const trigger = container.querySelector('button[aria-label="Settings"]');
    act(() => trigger.click());

    const onBtn = optionIn('Color-blind', 'On');
    const offBtn = optionIn('Color-blind', 'Off');
    expect(offBtn.getAttribute('aria-pressed')).toBe('true');
    expect(onBtn.getAttribute('aria-pressed')).toBe('false');

    act(() => onBtn.click());

    expect(pm.set).toHaveBeenCalledWith('colorBlindMode', true);
  });

  it('disables color-blind mode when selecting Off while enabled', () => {
    const { pm } = renderPanel({}, { colorBlindMode: true });
    const trigger = container.querySelector('button[aria-label="Settings"]');
    act(() => trigger.click());

    expect(optionIn('Color-blind', 'On').getAttribute('aria-pressed')).toBe('true');

    act(() => optionIn('Color-blind', 'Off').click());

    expect(pm.set).toHaveBeenCalledWith('colorBlindMode', false);
  });

  /*
   * -----------------------------------------------------------------------
   * Dice display mode
   * -----------------------------------------------------------------------
   */

  it('offers Auto by default and explains when the view changes', () => {
    renderPanel();
    act(() => container.querySelector('button[aria-label="Settings"]').click());
    const auto = optionIn('Dice style', 'Auto');
    expect(auto.getAttribute('aria-pressed')).toBe('true');
    expect(document.getElementById(auto.getAttribute('aria-describedby')).textContent).toContain(
      'smaller screens or when stacks would be hard to read'
    );
  });

  it.each([
    ['Auto', 'dice'],
    ['Stacks', 'stacks'],
    ['Angled', 'angled'],
    ['Face-on', 'face-on'],
    ['Number', 'number'],
  ])('shows and selects the %s dice style', (label, value) => {
    const { pm } = renderPanel({}, { diceDisplayMode: value });
    act(() => container.querySelector('button[aria-label="Settings"]').click());
    const button = optionIn('Dice style', label);
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(button.querySelector('svg').getAttribute('aria-hidden')).toBe('true');
    act(() => button.click());
    expect(pm.set).toHaveBeenCalledWith('diceDisplayMode', value);
  });

  /*
   * -----------------------------------------------------------------------
   * Sound
   * -----------------------------------------------------------------------
   */

  it('mutes when selecting Sound Off', () => {
    const { pm } = renderPanel();
    const trigger = container.querySelector('button[aria-label="Settings"]');
    act(() => trigger.click());

    const onBtn = optionIn('Sound', 'On');
    const offBtn = optionIn('Sound', 'Off');
    expect(onBtn.getAttribute('aria-pressed')).toBe('true');

    act(() => offBtn.click());

    expect(pm.set).toHaveBeenCalledWith('muted', true);
  });

  it('unmutes when selecting Sound On', () => {
    const { pm } = renderPanel({}, { muted: true });
    const trigger = container.querySelector('button[aria-label="Settings"]');
    act(() => trigger.click());

    const offBtn = optionIn('Sound', 'Off');
    expect(offBtn.getAttribute('aria-pressed')).toBe('true');

    act(() => optionIn('Sound', 'On').click());

    expect(pm.set).toHaveBeenCalledWith('muted', false);
  });

  /*
   * -----------------------------------------------------------------------
   * Animation speed
   * -----------------------------------------------------------------------
   */

  it('saves the animation speed as a number', () => {
    const { pm } = renderPanel();
    const trigger = container.querySelector('button[aria-label="Settings"]');
    act(() => trigger.click());

    const speedBtn = optionIn('Speed', '2x');
    expect(speedBtn).toBeTruthy();

    act(() => speedBtn.click());

    expect(pm.set).toHaveBeenCalledWith('animationSpeed', 2);
  });

  /*
   * -----------------------------------------------------------------------
   * Reduced motion
   * -----------------------------------------------------------------------
   */

  it('saves the reduced motion setting', () => {
    const { pm } = renderPanel();
    const trigger = container.querySelector('button[aria-label="Settings"]');
    act(() => trigger.click());

    const onBtn = optionIn('Reduce motion', 'On');
    expect(onBtn).toBeTruthy();

    act(() => onBtn.click());

    expect(pm.set).toHaveBeenCalledWith('reducedMotion', 'on');
  });

  /*
   * -----------------------------------------------------------------------
   * Board hints
   * -----------------------------------------------------------------------
   */

  it('shows the board-hints preference as on by default', () => {
    renderPanel();
    act(() => container.querySelector('button[aria-label="Settings"]').click());

    expect(optionIn('Board hints', 'On').getAttribute('aria-pressed')).toBe('true');
    expect(optionIn('Board hints', 'Off').getAttribute('aria-pressed')).toBe('false');
  });

  it('saves the board hints setting', () => {
    const { pm } = renderPanel();
    act(() => container.querySelector('button[aria-label="Settings"]').click());

    act(() => optionIn('Board hints', 'Off').click());

    expect(pm.set).toHaveBeenCalledWith('boardHints', 'off');
  });

  it('reflects board hints already turned off — the way back on', () => {
    renderPanel({}, { boardHints: 'off' });
    act(() => container.querySelector('button[aria-label="Settings"]').click());

    expect(optionIn('Board hints', 'Off').getAttribute('aria-pressed')).toBe('true');
  });

  it('offers connection lines by default even when board hints are off', () => {
    const { pm } = renderPanel({}, { boardHints: 'off' });
    act(() => container.querySelector('button[aria-label="Settings"]').click());
    expect(optionIn('Show connections', 'On').getAttribute('aria-pressed')).toBe('true');
    expect(optionIn('Show connections', 'Off').getAttribute('aria-pressed')).toBe('false');

    act(() => optionIn('Show connections', 'Off').click());
    expect(pm.set).toHaveBeenCalledExactlyOnceWith('showConnections', 'off');
  });

  it('allows restoring preview connections independently of board hints', () => {
    const { pm } = renderPanel({}, { showConnections: 'off' });
    act(() => container.querySelector('button[aria-label="Settings"]').click());
    expect(optionIn('Board hints', 'On').getAttribute('aria-pressed')).toBe('true');
    expect(optionIn('Show connections', 'Off').getAttribute('aria-pressed')).toBe('true');

    act(() => optionIn('Show connections', 'On').click());
    expect(pm.set).toHaveBeenCalledExactlyOnceWith('showConnections', 'on');
  });

  it.each([
    [undefined, 'On', 'Off'],
    ['off', 'Off', 'On'],
  ])('shows and changes the reselect shortcut with saved value %s', (saved, active, next) => {
    const { pm } = renderPanel({}, { rollOnReselect: saved });
    act(() => container.querySelector('button[aria-label="Settings"]').click());
    expect(optionIn('Reselect target to roll', active).getAttribute('aria-pressed')).toBe('true');
    const toggle = optionIn('Reselect target to roll', next);
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    act(() => toggle.click());
    expect(pm.set).toHaveBeenCalledExactlyOnceWith('rollOnReselect', next.toLowerCase());
  });

  /*
   * -----------------------------------------------------------------------
   * Escape and click-outside
   * -----------------------------------------------------------------------
   */

  it('closes the panel and returns focus to Settings on Escape', () => {
    renderPanel();
    const trigger = container.querySelector('button[aria-label="Settings"]');
    act(() => trigger.click());

    act(() => optionIn('Theme', 'Light').focus());

    act(() => {
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      );
    });

    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);
  });

  // The rules card layers over the dropdown and claims Escape from a capture-phase
  // window listener (RulesModal.jsx); one press must not close both. The same
  // yield is what lets KeyboardController pass Escape through to this panel.
  it('ignores an Escape another handler already claimed', () => {
    const { store } = renderPanel();
    const trigger = container.querySelector('button[aria-label="Settings"]');
    act(() => trigger.click());

    act(() => {
      const event = new KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
        cancelable: true,
      });
      event.preventDefault();
      document.dispatchEvent(event);
    });

    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(store.getState().settingsOpen).toBe(true);
  });

  it('consumes Escape while open so a screen-level handler does not also fire (#180)', () => {
    renderPanel();
    const trigger = container.querySelector('button[aria-label="Settings"]');
    act(() => trigger.click());

    // MapPreview's back-on-Escape listens on window, one hop up the bubble path.
    const onWindowEscape = vi.fn();
    window.addEventListener('keydown', onWindowEscape);
    try {
      act(() => {
        document.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
        );
      });
    } finally {
      window.removeEventListener('keydown', onWindowEscape);
    }

    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(onWindowEscape).not.toHaveBeenCalled();
  });

  it('closes panel on click outside', () => {
    renderPanel();
    const trigger = container.querySelector('button[aria-label="Settings"]');
    act(() => trigger.click());

    expect(container.textContent).toContain('Settings');

    // Create an element outside the panel to click on
    const outside = document.createElement('div');
    document.body.appendChild(outside);

    act(() => {
      outside.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    });

    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    document.body.removeChild(outside);
  });

  it('stays open when clicking an option inside the panel', () => {
    renderPanel();
    const trigger = container.querySelector('button[aria-label="Settings"]');
    act(() => trigger.click());

    // A pointerdown inside the panel must not trip the click-outside handler.
    act(() => {
      optionIn('Theme', 'Light').dispatchEvent(new Event('pointerdown', { bubbles: true }));
    });

    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(container.textContent).toContain('Settings');
  });

  /*
   * -----------------------------------------------------------------------
   * Open animation
   * -----------------------------------------------------------------------
   */

  it('applies the open animation class by default', () => {
    renderPanel();
    const trigger = container.querySelector('button[aria-label="Settings"]');
    act(() => trigger.click());

    const panel = container.querySelector('.dw-set-panel');
    expect(panel.classList.contains('tt-popup-anim')).toBe(true);
  });

  it('omits the open animation class when reduced motion is on', () => {
    renderPanel({}, { reducedMotion: 'on' });
    const trigger = container.querySelector('button[aria-label="Settings"]');
    act(() => trigger.click());

    const panel = container.querySelector('.dw-set-panel');
    expect(panel.classList.contains('tt-popup-anim')).toBe(false);
  });

  /*
   * -----------------------------------------------------------------------
   * Source link (#183)
   * -----------------------------------------------------------------------
   */

  it('offers a source-repository link in the open panel', () => {
    renderPanel();
    const trigger = container.querySelector('button[aria-label="Settings"]');
    act(() => trigger.click());

    const link = container.querySelector('.dw-set-footer a');
    expect(link).toBeTruthy();
    expect(link.textContent.trim()).toBe('Source on GitHub');
    expect(link.getAttribute('href')).toBe(REPO_URL);
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toContain('noopener');
  });

  it('hides the source link while the panel is closed', () => {
    renderPanel();
    expect(container.querySelector('.dw-set-footer')).toBeNull();
  });

  /*
   * -----------------------------------------------------------------------
   * Touch targets (#222 item 4)
   * -----------------------------------------------------------------------
   */

  it('uses the same touch targets for every setting', () => {
    renderPanel();
    act(() => container.querySelector('button[aria-label="Settings"]').click());

    const options = [...container.querySelectorAll('[role="group"] button')];
    expect(options.length).toBeGreaterThan(0);
    expect(options.every(option => option.classList.contains('dw-set-opt'))).toBe(true);
  });

  it('connects the trigger to its named panel only while open', () => {
    renderPanel();
    const trigger = container.querySelector('button[aria-label="Settings"]');
    expect(trigger.hasAttribute('aria-controls')).toBe(false);
    act(() => trigger.click());
    const panel = document.getElementById(trigger.getAttribute('aria-controls'));
    expect(panel.classList.contains('dw-set-panel')).toBe(true);
    expect(document.getElementById(panel.getAttribute('aria-labelledby')).textContent).toBe(
      'Settings'
    );
    act(() => trigger.click());
    expect(trigger.hasAttribute('aria-controls')).toBe(false);
  });

  /*
   * -----------------------------------------------------------------------
   * Null guard
   * -----------------------------------------------------------------------
   */

  it('selects one default per setting when preferences are unavailable', () => {
    renderPanel({ preferences: null });
    act(() => container.querySelector('button[aria-label="Settings"]').click());

    const groups = container.querySelectorAll('[role="group"]');
    expect(groups.length).toBeGreaterThan(0);
    for (const group of groups) {
      expect(group.querySelectorAll('[aria-pressed="true"]')).toHaveLength(1);
    }
    expect(optionIn('Reselect target to roll', 'On').getAttribute('aria-pressed')).toBe('true');
  });
});
