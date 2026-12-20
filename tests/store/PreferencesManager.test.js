// @vitest-environment jsdom
import { createPreferencesManager } from '../../src/store/PreferencesManager.js';

describe('PreferencesManager', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  describe('defaults', () => {
    it('returns default values when localStorage is empty', () => {
      const pm = createPreferencesManager();
      expect(pm.getAll()).toEqual({
        theme: 'dark',
        colorBlindMode: false,
        diceDisplayMode: 'dice',
        animationSpeed: 1,
        reducedMotion: 'system',
        muted: false,
        boardHints: 'on',
        showConnections: 'on',
        rollOnReselect: 'on',
      });
      pm.destroy();
    });
  });

  describe('get/set', () => {
    it('gets and sets individual preferences', () => {
      const pm = createPreferencesManager();
      expect(pm.set('theme', 'light')).toBe(true);
      expect(pm.get('theme')).toBe('light');
      pm.destroy();
    });

    it('warns and ignores unknown keys on set', () => {
      const pm = createPreferencesManager();
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      expect(pm.set('unknownKey', 'value')).toBe(false);
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('Unknown preference key'));
      warnSpy.mockRestore();
      pm.destroy();
    });

    it('warns and returns undefined for unknown keys on get', () => {
      const pm = createPreferencesManager();
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      expect(pm.get('unknownKey')).toBeUndefined();
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('Unknown preference key'));
      warnSpy.mockRestore();
      pm.destroy();
    });

    it('warns and rejects invalid value types', () => {
      const pm = createPreferencesManager();
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      expect(pm.set('animationSpeed', 'banana')).toBe(false);
      expect(pm.get('animationSpeed')).toBe(1); // unchanged default
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('Invalid value'), 'banana');
      warnSpy.mockRestore();
      pm.destroy();
    });

    it('rejects out-of-range animationSpeed values', () => {
      const pm = createPreferencesManager();
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      pm.set('animationSpeed', -1);
      expect(pm.get('animationSpeed')).toBe(1);
      pm.set('animationSpeed', 0);
      expect(pm.get('animationSpeed')).toBe(1);
      warnSpy.mockRestore();
      pm.destroy();
    });

    it('rejects invalid muted values', () => {
      const pm = createPreferencesManager();
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      pm.set('muted', 'yes');
      expect(pm.get('muted')).toBe(false);
      warnSpy.mockRestore();
      pm.destroy();
    });

    it.each(['dice', 'number', 'stacks', 'angled', 'face-on'])(
      'restores the %s dice preference after a reload',
      mode => {
        const pm = createPreferencesManager();
        pm.set('diceDisplayMode', mode === 'dice' ? 'stacks' : 'dice');
        expect(pm.set('diceDisplayMode', mode)).toBe(true);
        pm.destroy();
        const restored = createPreferencesManager();
        expect(restored.get('diceDisplayMode')).toBe(mode);
        restored.destroy();
      }
    );

    it('rejects invalid diceDisplayMode values', () => {
      const pm = createPreferencesManager();
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      pm.set('diceDisplayMode', 'pips');
      expect(pm.get('diceDisplayMode')).toBe('dice');
      pm.set('diceDisplayMode', 'number');
      expect(pm.get('diceDisplayMode')).toBe('number');
      warnSpy.mockRestore();
      pm.destroy();
    });

    it('rejects invalid reducedMotion values', () => {
      const pm = createPreferencesManager();
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      pm.set('reducedMotion', 'invalid');
      expect(pm.get('reducedMotion')).toBe('system');
      warnSpy.mockRestore();
      pm.destroy();
    });

    it('rejects invalid theme values', () => {
      const pm = createPreferencesManager();
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      pm.set('theme', 123);
      expect(pm.get('theme')).toBe('dark');
      warnSpy.mockRestore();
      pm.destroy();
    });

    it('does not notify when value is unchanged', () => {
      const pm = createPreferencesManager();
      const listener = vi.fn();
      pm.subscribe(listener);
      expect(pm.set('theme', 'dark')).toBe(true); // returns true even for no-op
      expect(listener).not.toHaveBeenCalled();
      pm.destroy();
    });
  });

  describe('persistence', () => {
    it('saves to localStorage on set', () => {
      const pm = createPreferencesManager();
      pm.set('theme', 'light');
      const stored = JSON.parse(localStorage.getItem('dicewars_prefs'));
      expect(stored.theme).toBe('light');
      pm.destroy();
    });

    it('loads from localStorage on creation', () => {
      localStorage.setItem('dicewars_prefs', JSON.stringify({ theme: 'light', animationSpeed: 2 }));
      const pm = createPreferencesManager();
      expect(pm.get('theme')).toBe('light');
      expect(pm.get('animationSpeed')).toBe(2);
      // Non-stored keys use defaults
      expect(pm.get('colorBlindMode')).toBe(false);
      pm.destroy();
    });

    it('rejects invalid values from localStorage', () => {
      localStorage.setItem(
        'dicewars_prefs',
        JSON.stringify({ theme: 'neon', animationSpeed: 'fast', colorBlindMode: 'yes' })
      );
      const pm = createPreferencesManager();
      // All invalid values should be ignored; defaults used
      expect(pm.get('theme')).toBe('dark');
      expect(pm.get('animationSpeed')).toBe(1);
      expect(pm.get('colorBlindMode')).toBe(false);
      pm.destroy();
    });

    it('handles corrupt localStorage gracefully', () => {
      localStorage.setItem('dicewars_prefs', 'not-json');
      const pm = createPreferencesManager();
      expect(pm.getAll()).toEqual({
        theme: 'dark',
        colorBlindMode: false,
        diceDisplayMode: 'dice',
        animationSpeed: 1,
        reducedMotion: 'system',
        muted: false,
        boardHints: 'on',
        showConnections: 'on',
        rollOnReselect: 'on',
      });
      pm.destroy();
    });
  });

  describe.each(['boardHints', 'showConnections', 'rollOnReselect'])('%s', key => {
    it('defaults to on and round-trips a valid value through localStorage', () => {
      const pm = createPreferencesManager();
      expect(pm.get(key)).toBe('on');
      expect(pm.set(key, 'off')).toBe(true);
      expect(pm.get(key)).toBe('off');
      pm.destroy();

      // A second manager reads the persisted value rather than the default.
      const reloaded = createPreferencesManager();
      expect(reloaded.get(key)).toBe('off');
      reloaded.destroy();
    });

    it('rejects values off the on/off pair', () => {
      const pm = createPreferencesManager();
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      for (const bad of ['yes', true, 1, null]) {
        expect(pm.set(key, bad)).toBe(false);
      }
      expect(pm.get(key)).toBe('on');
      warnSpy.mockRestore();
      pm.destroy();
    });

    it('ignores an invalid persisted value', () => {
      localStorage.setItem('dicewars_prefs', JSON.stringify({ [key]: 'maybe' }));
      const pm = createPreferencesManager();
      expect(pm.get(key)).toBe('on');
      pm.destroy();
    });
  });

  it('keeps board hints and preview connections independent when upgrading older preferences', () => {
    localStorage.setItem('dicewars_prefs', JSON.stringify({ boardHints: 'off' }));
    const pm = createPreferencesManager();
    expect(pm.getAll()).toMatchObject({
      boardHints: 'off',
      showConnections: 'on',
      rollOnReselect: 'on',
    });
    pm.set('showConnections', 'off');
    expect(pm.get('boardHints')).toBe('off');
    pm.set('boardHints', 'on');
    pm.destroy();

    const reloaded = createPreferencesManager();
    expect(reloaded.getAll()).toMatchObject({ boardHints: 'on', showConnections: 'off' });
    reloaded.destroy();
  });

  describe('subscribe', () => {
    it('notifies subscribers on change', () => {
      const pm = createPreferencesManager();
      const listener = vi.fn();
      pm.subscribe(listener);
      pm.set('colorBlindMode', true);
      expect(listener).toHaveBeenCalledWith(expect.objectContaining({ colorBlindMode: true }));
      pm.destroy();
    });

    it('returns unsubscribe function', () => {
      const pm = createPreferencesManager();
      const listener = vi.fn();
      const unsub = pm.subscribe(listener);
      unsub();
      pm.set('theme', 'light');
      expect(listener).not.toHaveBeenCalled();
      pm.destroy();
    });

    it('isolates subscriber errors', () => {
      const pm = createPreferencesManager();
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const badListener = () => {
        throw new Error('boom');
      };
      const goodListener = vi.fn();
      pm.subscribe(badListener);
      pm.subscribe(goodListener);
      pm.set('theme', 'light');
      expect(goodListener).toHaveBeenCalled();
      errorSpy.mockRestore();
      pm.destroy();
    });
  });

  describe('effectiveReducedMotion', () => {
    it('returns false when reducedMotion is "off"', () => {
      const pm = createPreferencesManager();
      pm.set('reducedMotion', 'off');
      expect(pm.effectiveReducedMotion()).toBe(false);
      pm.destroy();
    });

    it('returns true when reducedMotion is "on"', () => {
      const pm = createPreferencesManager();
      pm.set('reducedMotion', 'on');
      expect(pm.effectiveReducedMotion()).toBe(true);
      pm.destroy();
    });

    it('defers to system when reducedMotion is "system"', () => {
      const pm = createPreferencesManager();
      // In test environment, matchMedia returns false by default
      expect(pm.effectiveReducedMotion()).toBe(false);
      pm.destroy();
    });

    /*
     * tests/setup.js stubs `window.matchMedia` because this jsdom has none, and
     * says a test that wants the catch branch back can delete it locally — this
     * is that test, and the only coverage the branch has since the stub landed
     * (#211 item 5). A browser without the API is the real case behind it: the
     * manager has to come up, warn, and fall back to "no system preference",
     * because a thrown constructor would take the whole app with it.
     */
    it('comes up without window.matchMedia at all, deferring to the stored setting', () => {
      const realMatchMedia = window.matchMedia;
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      try {
        delete window.matchMedia;
        const pm = createPreferencesManager();

        expect(warnSpy).toHaveBeenCalledWith(
          expect.stringContaining('Cannot detect system motion preference'),
          expect.any(Error)
        );

        // 'system' with no system to ask: the documented fallback, not a throw.
        expect(pm.effectiveReducedMotion()).toBe(false);
        // ...and an explicit setting is still honoured in both directions.
        pm.set('reducedMotion', 'on');
        expect(pm.effectiveReducedMotion()).toBe(true);
        pm.set('reducedMotion', 'off');
        expect(pm.effectiveReducedMotion()).toBe(false);

        // destroy() has no query to unsubscribe from, and must not mind.
        expect(() => pm.destroy()).not.toThrow();
      } finally {
        window.matchMedia = realMatchMedia;
        warnSpy.mockRestore();
      }
    });
  });

  describe('destroy', () => {
    it('clears all listeners', () => {
      const pm = createPreferencesManager();
      const listener = vi.fn();
      pm.subscribe(listener);
      pm.destroy();
      pm.set('theme', 'light');
      expect(listener).not.toHaveBeenCalled();
    });
  });

  describe('muted preference integration', () => {
    it('syncs muted preference to a sound manager via subscriber', () => {
      const pm = createPreferencesManager();
      const mockSoundManager = { setEnabled: vi.fn() };

      pm.subscribe(prefs => {
        mockSoundManager.setEnabled(!prefs.muted);
      });

      pm.set('muted', true);
      expect(mockSoundManager.setEnabled).toHaveBeenCalledWith(false);

      pm.set('muted', false);
      expect(mockSoundManager.setEnabled).toHaveBeenCalledWith(true);

      pm.destroy();
    });
  });
});
