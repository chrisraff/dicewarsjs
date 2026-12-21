const STORAGE_KEY = 'dicewars_prefs';

// Keep the existing saved values for the automatic view and plain counts.
export const DICE_STYLES = {
  Auto: 'dice',
  Stacks: 'stacks',
  Angled: 'angled',
  'Face-on': 'face-on',
  Number: 'number',
};

export const DEFAULTS = {
  theme: 'dark',
  colorBlindMode: false,
  diceDisplayMode: DICE_STYLES.Auto,
  animationSpeed: 1,
  reducedMotion: 'system', // 'system' | 'on' | 'off'
  muted: false,
  boardHints: 'on', // 'on' | 'off'
  // Applies only to attack previews. Inspecting the largest group always shows its links.
  showConnections: 'on', // 'on' | 'off'
  rollOnReselect: 'on', // 'on' | 'off'
};

const isOnOff = value => value === 'on' || value === 'off';

const VALIDATORS = {
  theme: v => v === 'dark' || v === 'light',
  colorBlindMode: v => typeof v === 'boolean',
  diceDisplayMode: v => Object.values(DICE_STYLES).includes(v),
  animationSpeed: v => typeof v === 'number' && v > 0 && v <= 10,
  reducedMotion: v => v === 'system' || isOnOff(v),
  muted: v => typeof v === 'boolean',
  boardHints: isOnOff,
  showConnections: isOnOff,
  rollOnReselect: isOnOff,
};

function isKnown(key) {
  if (Object.hasOwn(DEFAULTS, key)) return true;
  console.warn(`[PreferencesManager] Unknown preference key: "${key}"`);
  return false;
}

export function createPreferencesManager() {
  let prefs = { ...DEFAULTS };
  const listeners = new Set();

  // Load from localStorage
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored) {
      const parsed = JSON.parse(stored);
      // Only merge known keys with valid values to avoid stale/invalid data
      for (const key of Object.keys(DEFAULTS)) {
        if (VALIDATORS[key](parsed[key])) prefs[key] = parsed[key];
      }
    }
  } catch (err) {
    console.warn('[PreferencesManager] Failed to load preferences:', err);
  }

  // Track system reduced-motion preference
  let systemReducedMotion = false;
  let motionQuery = null;

  try {
    motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    systemReducedMotion = motionQuery.matches;
    motionQuery.addEventListener('change', handleMotionChange);
  } catch (err) {
    console.warn('[PreferencesManager] Cannot detect system motion preference:', err);
  }

  function handleMotionChange(e) {
    systemReducedMotion = e.matches;
    notify();
  }

  function notify() {
    for (const fn of listeners) {
      try {
        fn(prefs);
      } catch (err) {
        console.error('[PreferencesManager] Subscriber threw:', err);
      }
    }
  }

  function set(key, value) {
    if (!isKnown(key)) return false;
    if (!VALIDATORS[key](value)) {
      console.warn(`[PreferencesManager] Invalid value for "${key}":`, value);
      return false;
    }
    if (prefs[key] === value) return true;
    prefs = { ...prefs, [key]: value };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
    } catch (err) {
      console.warn('[PreferencesManager] Failed to save preferences:', err);
    }
    notify();
    return true;
  }

  return {
    get: key => (isKnown(key) ? prefs[key] : undefined),
    getAll: () => ({ ...prefs }),
    set,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    effectiveReducedMotion() {
      return prefs.reducedMotion === 'system' ? systemReducedMotion : prefs.reducedMotion === 'on';
    },
    destroy() {
      motionQuery?.removeEventListener('change', handleMotionChange);
      listeners.clear();
    },
  };
}
