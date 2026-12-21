// @vitest-environment jsdom
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { SettingsPanel } from '../../src/ui/SettingsPanel.jsx';
import { createGameStore } from '../../src/store/GameStore.js';
import { ErrorBoundary } from '../../src/ui/ErrorBoundary.jsx';
import { REPO_URL } from '../../src/ui/menuChrome.jsx';
import { click, press, uiHost } from './fixtures.js';

const host = uiHost();
const trigger = () => host.querySelector('button[aria-label="Settings"]');
const group = label => host.querySelector(`[role="group"][aria-label="${label}"]`);
const option = (label, choice) =>
  [...group(label).querySelectorAll('button')].find(b => b.lastChild.textContent === choice);

function mount(state = {}) {
  const store = createGameStore(state);
  const set = vi.fn((key, value) =>
    store.setState({ preferences: { ...store.getState().preferences, [key]: value } })
  );
  const panel = h(SettingsPanel, { store, preferencesManager: { set } });
  act(() => render(h(ErrorBoundary, null, panel), host));
  return { store, set };
}

afterEach(() => vi.restoreAllMocks());

it('links the trigger to the named panel while open and reflects external changes', () => {
  const { store } = mount();
  const button = trigger();
  expect(button.querySelector('svg').getAttribute('aria-hidden')).toBe('true');
  expect(button.getAttribute('aria-expanded')).toBe('false');
  expect(button.hasAttribute('aria-controls')).toBe(false);
  click(button);
  expect(store.getState().settingsOpen).toBe(true);
  expect(button.getAttribute('aria-expanded')).toBe('true');
  const panel = document.getElementById(button.getAttribute('aria-controls'));
  expect(document.getElementById(panel.getAttribute('aria-labelledby')).textContent).toBe(
    'Settings'
  );
  expect(panel.classList.contains('tt-popup-anim')).toBe(true);
  const link = panel.querySelector('a');
  expect(link.href).toBe(REPO_URL);
  expect(link.target).toBe('_blank');
  expect(link.rel).toContain('noopener');
  click(button);
  expect(button.hasAttribute('aria-controls')).toBe(false);
  expect(store.getState().settingsOpen).toBe(false);
  expect(host.querySelector('a')).toBeNull();

  act(() => store.setState({ settingsOpen: true, preferences: { reducedMotion: 'on' } }));
  expect(button.getAttribute('aria-expanded')).toBe('true');
  expect(host.querySelector('.dw-set-panel').classList.contains('tt-popup-anim')).toBe(false);
});

it('clears the keyboard lock even if the error boundary unmounts an open panel', () => {
  const { store } = mount({ settingsOpen: true });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const preferences = {
    get theme() {
      throw new Error('preferences unreadable');
    },
  };
  act(() => store.setState({ preferences }));
  expect(trigger()).toBeNull();
  expect(host.querySelector('[role="alert"]')).toBeTruthy();
  expect(store.getState().settingsOpen).toBe(false);
});

it('uses one default and a consistent touch target for every setting', () => {
  mount({ settingsOpen: true, preferences: null });
  for (const row of host.querySelectorAll('[role="group"]')) {
    expect(row.querySelectorAll('[aria-pressed="true"]')).toHaveLength(1);
    expect(row.querySelector('button:not(.dw-set-opt)')).toBeNull();
  }
  const auto = option('Dice style', 'Auto');
  expect(auto.getAttribute('aria-pressed')).toBe('true');
  expect(document.getElementById(auto.getAttribute('aria-describedby')).textContent).toContain(
    'smaller screens or when stacks would be hard to read'
  );
});

it.each([
  ['Theme', 'theme', 'Dark', 'Light', 'light', 'dark'],
  ['Color-blind', 'colorBlindMode', 'Off', 'On', true, false],
  ['Sound', 'muted', 'On', 'Off', true, false],
  ['Speed', 'animationSpeed', '1x', '2x', 2, 1],
  ['Reduce motion', 'reducedMotion', 'System', 'On', 'on', 'system'],
  ['Board hints', 'boardHints', 'On', 'Off', 'off', 'on'],
  ['Show connections', 'showConnections', 'On', 'Off', 'off', 'on'],
  ['Reselect target to roll', 'rollOnReselect', 'On', 'Off', 'off', 'on'],
])(
  'round trips %s through the correct stored values',
  (label, key, initial, next, value, reset) => {
    const { set } = mount({ settingsOpen: true });
    const active = () => group(label).querySelector('[aria-pressed="true"]');
    expect(active()).toBe(option(label, initial));
    click(option(label, next));
    expect(set).toHaveBeenCalledExactlyOnceWith(key, value);
    expect(active()).toBe(option(label, next));
    click(option(label, initial));
    expect(set).toHaveBeenLastCalledWith(key, reset);
    expect(active()).toBe(option(label, initial));
  }
);

it('keeps connection lines independent of board hints', () => {
  mount({ settingsOpen: true, preferences: { boardHints: 'off' } });
  expect(option('Show connections', 'On').getAttribute('aria-pressed')).toBe('true');
  click(option('Show connections', 'Off'));
  click(option('Board hints', 'On'));
  expect(option('Show connections', 'Off').getAttribute('aria-pressed')).toBe('true');
});

it('selects every dice style with a decorative preview', () => {
  const { set } = mount({ settingsOpen: true });
  for (const [label, value] of Object.entries({
    Stacks: 'stacks',
    Angled: 'angled',
    'Face-on': 'face-on',
    Number: 'number',
    Auto: 'dice',
  })) {
    const button = option('Dice style', label);
    expect(button.querySelector('svg').getAttribute('aria-hidden')).toBe('true');
    click(button);
    expect(set).toHaveBeenLastCalledWith('diceDisplayMode', value);
    expect(button.getAttribute('aria-pressed')).toBe('true');
  }
});

it('claims Escape only if available and restores focus without bubbling to the screen', () => {
  const { store } = mount({ settingsOpen: true });
  option('Theme', 'Light').focus();
  const handled = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
  handled.preventDefault();
  act(() => document.dispatchEvent(handled));
  expect(store.getState().settingsOpen).toBe(true);
  const onWindowEscape = vi.fn();
  window.addEventListener('keydown', onWindowEscape);
  try {
    expect(press('Escape').defaultPrevented).toBe(true);
    expect(onWindowEscape).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(trigger());
    expect(store.getState().settingsOpen).toBe(false);
  } finally {
    window.removeEventListener('keydown', onWindowEscape);
  }
});

it('closes only on outside pointer presses', () => {
  const { store } = mount({ settingsOpen: true });
  const touch = el => act(() => el.dispatchEvent(new Event('pointerdown', { bubbles: true })));
  touch(option('Theme', 'Light'));
  expect(store.getState().settingsOpen).toBe(true);
  touch(document.body);
  expect(store.getState().settingsOpen).toBe(false);
});
