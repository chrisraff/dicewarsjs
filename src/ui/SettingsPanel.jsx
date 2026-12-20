import { useCallback, useEffect, useRef } from 'preact/hooks';
import { TableIcon } from './tabletopIcons.jsx';
import { StackIcon } from './StackIcon.jsx';
import { useGameStore } from './hooks/useGameStore.js';
import { DEFAULTS as PREF_DEFAULTS, DICE_STYLES } from '../store/PreferencesManager.js';
import { REPO_URL } from './menuChrome.jsx';
import './dialogs.css';

// How to play refers to these Settings rows by name.
export const BOARD_HINTS_LABEL = 'Board hints';
export const DICE_STYLE_LABEL = 'Dice style';
export const ROLL_ON_RESELECT_LABEL = 'Reselect target to roll';

// Map each visible choice to the value PreferencesManager stores. Sound has inverted polarity.
const ON_OFF = { On: 'on', Off: 'off' };
const GROUPS = [
  { key: 'theme', label: 'Theme', options: { Dark: 'dark', Light: 'light' } },
  { key: 'colorBlindMode', label: 'Color-blind', options: { On: true, Off: false } },
  { key: 'diceDisplayMode', label: DICE_STYLE_LABEL, options: DICE_STYLES },
  { key: 'boardHints', label: BOARD_HINTS_LABEL, options: ON_OFF },
  { key: 'showConnections', label: 'Show connections', options: ON_OFF },
  { key: 'rollOnReselect', label: ROLL_ON_RESELECT_LABEL, options: ON_OFF },
  { key: 'muted', label: 'Sound', options: { On: false, Off: true } },
  { key: 'animationSpeed', label: 'Speed', options: { '0.5x': 0.5, '1x': 1, '2x': 2, '4x': 4 } },
  { key: 'reducedMotion', label: 'Reduce motion', options: { System: 'system', ...ON_OFF } },
];

function OptionGroup({ label, options, value, onSelect, colorBlind }) {
  const dice = options === DICE_STYLES;
  return (
    <div className={dice ? 'dw-set-group dw-set-styles' : 'dw-set-group'}>
      <div className="dw-set-label">{label}</div>
      <div className="dw-set-row" role="group" aria-label={label}>
        {Object.entries(options).map(([choice, stored]) => (
          <button
            key={choice}
            type="button"
            className="dw-set-opt"
            aria-describedby={dice && stored === DICE_STYLES.Auto ? 'dw-auto-dice' : undefined}
            aria-pressed={stored === value}
            onClick={() => onSelect(stored)}
          >
            {dice &&
              (stored === DICE_STYLES.Auto ? (
                <TableIcon name="devices" />
              ) : (
                <StackIcon owner={2} count={3} mode={stored} colorBlind={colorBlind} />
              ))}
            {choice}
          </button>
        ))}
      </div>
      {dice && (
        <small id="dw-auto-dice">
          Auto uses angled dice on smaller screens or when stacks would be hard to read.
        </small>
      )}
    </div>
  );
}

export function SettingsPanel({ store, preferencesManager }) {
  // KeyboardController stands down while Settings is open. Board presses still reach
  // handleTerritoryClick, but confirmAttack refuses to roll while settingsOpen is set.
  // Clear the flag even if an error boundary unmounts the dropdown.
  const open = useGameStore(store, s => s.settingsOpen);
  const setOpen = useCallback(value => store.setState({ settingsOpen: value }), [store]);
  useEffect(() => () => store.setState({ settingsOpen: false }), [store]);
  const wrapperRef = useRef(null);
  const triggerRef = useRef(null);
  const prefs = useGameStore(store, s => s.preferences) || PREF_DEFAULTS;

  useEffect(() => {
    if (!open) return;
    function handleKey(e) {
      // Rules gets Escape in capture. Claim it before the screen's window listener.
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus({ preventScroll: true });
    }
    function handleOutside(e) {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target)) {
        setOpen(false);
      }
    }
    document.addEventListener('keydown', handleKey);
    document.addEventListener('pointerdown', handleOutside);
    document.addEventListener('focusin', handleOutside);
    return () => {
      document.removeEventListener('keydown', handleKey);
      document.removeEventListener('pointerdown', handleOutside);
      document.removeEventListener('focusin', handleOutside);
    };
  }, [open, setOpen]);

  const animate = prefs.reducedMotion !== 'on';

  return (
    <div className="tt-settings" ref={wrapperRef}>
      <button
        ref={triggerRef}
        type="button"
        className="dw-set-die"
        onClick={() => setOpen(!open)}
        aria-label="Settings"
        aria-expanded={open}
        aria-controls={open ? 'dw-settings' : undefined}
      >
        <TableIcon name="sliders" />
      </button>
      {open && (
        <section
          id="dw-settings"
          aria-labelledby="dw-settings-title"
          className={animate ? 'dw-set-panel tt-popup-anim' : 'dw-set-panel'}
        >
          <h2 id="dw-settings-title" className="dw-set-heading">
            Settings
          </h2>

          {GROUPS.map(({ key, label, options }) => (
            <OptionGroup
              key={key}
              label={label}
              options={options}
              colorBlind={prefs.colorBlindMode}
              value={prefs[key] ?? PREF_DEFAULTS[key]}
              onSelect={value => preferencesManager.set(key, value)}
            />
          ))}

          <div className="dw-set-footer">
            <a href={REPO_URL} target="_blank" rel="noopener noreferrer">
              Source on GitHub
            </a>
          </div>
        </section>
      )}
    </div>
  );
}
