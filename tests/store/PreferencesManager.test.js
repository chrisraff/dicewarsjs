// @vitest-environment jsdom
import { createPreferencesManager } from '../../src/store/PreferencesManager.js';

let warn;
beforeEach(() => {
  localStorage.clear();
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('loads valid saved settings only, falling back to the defaults for stale or invalid entries', () => {
  localStorage.setItem(
    'dicewars_prefs',
    JSON.stringify({
      theme: 'light',
      muted: true,
      diceDisplayMode: 'old',
      boardHints: false,
      old: 1,
    })
  );
  const prefs = createPreferencesManager();
  expect(prefs.getAll()).toEqual({
    theme: 'light',
    colorBlindMode: false,
    diceDisplayMode: 'dice',
    animationSpeed: 1,
    reducedMotion: 'system',
    muted: true,
    boardHints: 'on',
    showConnections: 'on',
    rollOnReselect: 'on',
  });
  expect(warn).not.toHaveBeenCalled();
  prefs.destroy();
});

it('round-trips all dice styles and board switches through localStorage', () => {
  const prefs = createPreferencesManager();
  for (const key of ['boardHints', 'showConnections', 'rollOnReselect']) prefs.set(key, 'off');
  for (const style of ['number', 'stacks', 'angled', 'face-on', 'dice']) {
    expect(prefs.set('diceDisplayMode', style)).toBe(true);
    const loaded = createPreferencesManager();
    expect(loaded.getAll()).toMatchObject({
      boardHints: 'off',
      showConnections: 'off',
      rollOnReselect: 'off',
      diceDisplayMode: style,
    });
    loaded.destroy();
  }
  prefs.destroy();
});

it('rejects unknown keys and invalid settings without notifying or persisting', () => {
  const prefs = createPreferencesManager();
  const listener = vi.fn();
  prefs.subscribe(listener);
  for (const key of ['missing', 'toString', '__proto__']) {
    expect(prefs.get(key)).toBeUndefined();
    expect(prefs.set(key, 'on')).toBe(false);
  }
  expect(warn).toHaveBeenCalledWith(expect.stringContaining('Unknown preference key'));
  for (const [key, value] of [
    ['theme', 'blue'],
    ['muted', 'false'],
    ['colorBlindMode', 1],
    ['animationSpeed', 0],
    ['animationSpeed', 11],
    ['animationSpeed', '1'],
    ['reducedMotion', true],
    ['diceDisplayMode', 'hex'],
    ['boardHints', 'auto'],
    ['showConnections', false],
    ['rollOnReselect', null],
  ]) {
    expect(prefs.set(key, value)).toBe(false);
    expect(warn).toHaveBeenLastCalledWith(expect.stringContaining(key), value);
  }
  expect(localStorage.length).toBe(0);
  expect(listener).not.toHaveBeenCalled();
  prefs.destroy();
});

it('isolates subscriber failures, skips unchanged values, and honors unsubscribe and destroy', () => {
  const prefs = createPreferencesManager();
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  const listener = vi.fn();
  const unsubscribe = prefs.subscribe(() => {
    throw new Error('bad listener');
  });
  prefs.subscribe(listener);
  expect(prefs.set('muted', true)).toBe(true);
  expect(prefs.set('muted', true)).toBe(true);
  expect(listener).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ muted: true }));
  unsubscribe();
  prefs.set('muted', false);
  prefs.destroy();
  prefs.set('muted', true);
  expect(error).toHaveBeenCalledTimes(1);
  expect(listener).toHaveBeenCalledTimes(2);
});

it('keeps working in memory when settings cannot be loaded or saved', () => {
  localStorage.setItem('dicewars_prefs', '{broken');
  const prefs = createPreferencesManager();
  expect(prefs.get('theme')).toBe('dark');
  expect(warn).toHaveBeenCalledWith(expect.stringContaining('load'), expect.any(Error));
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('quota');
  });
  const listener = vi.fn();
  prefs.subscribe(listener);
  expect(prefs.set('theme', 'light')).toBe(true);
  expect(listener).toHaveBeenCalledWith(expect.objectContaining({ theme: 'light' }));
  expect(warn).toHaveBeenCalledWith(expect.stringContaining('save'), expect.any(Error));
  prefs.destroy();
});

it('follows system motion changes until overridden and detaches the listener on destroy', () => {
  const query = { matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() };
  vi.spyOn(window, 'matchMedia').mockReturnValue(query);
  const prefs = createPreferencesManager();
  const listener = vi.fn();
  prefs.subscribe(listener);
  const onChange = query.addEventListener.mock.calls[0][1];
  expect(prefs.effectiveReducedMotion()).toBe(false);
  onChange({ matches: true });
  expect(listener).toHaveBeenCalledOnce();
  expect(prefs.effectiveReducedMotion()).toBe(true);
  prefs.set('reducedMotion', 'off');
  expect(prefs.effectiveReducedMotion()).toBe(false);
  prefs.destroy();
  expect(query.removeEventListener).toHaveBeenCalledWith('change', onChange);
});

it('honors an explicit motion setting without matchMedia', () => {
  vi.stubGlobal('matchMedia', undefined);
  const prefs = createPreferencesManager();
  expect(warn).toHaveBeenCalledWith(expect.stringContaining('Cannot detect'), expect.any(Error));
  expect(prefs.effectiveReducedMotion()).toBe(false);
  prefs.set('reducedMotion', 'on');
  expect(prefs.effectiveReducedMotion()).toBe(true);
  prefs.destroy();
});
