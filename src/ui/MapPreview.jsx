/**
 * Review a board before starting. Back edits the setup, New map keeps it
 * and changes the board. Daily Conquest has one fixed board per day.
 *
 * @module ui/MapPreview
 */

import { useEffect, useRef } from 'preact/hooks';
import { useGameStore } from './hooks/useGameStore.js';
import { DIFFICULTY_MODES } from '../ai/difficultyModes.js';
import { LUCK_LEVELS } from '../utils/config.js';
import { formatDailyDate } from '../game/dailyChallenge.js';
import { COLORBLIND_PLAYER_COLOR_NAMES, PLAYER_COLOR_NAMES } from '../renderer/constants.js';
import { SeatBadge, TableIcon } from './tabletopIcons.jsx';
import './mapPreview.css';

/** "Medium" → "medium map"; unknown/missing sizes are simply left out. */
const mapSizeLabel = mapSize => (typeof mapSize === 'string' ? `${mapSize} map` : null);

/** Preset name, or "custom" for a hand-picked lineup; anything else is left out. */
const difficultyLabel = difficulty =>
  DIFFICULTY_MODES[difficulty]?.name.toLowerCase() ?? (difficulty === 'custom' ? 'custom' : null);

/**
 * "lucky" / "very lucky" (#179) — the name of the rung the *engine* is playing,
 * read off the game's own `config.handicap`, not the remembered preference.
 *
 * They differ: the controller stores the picked rung even for an AI-vs-AI game,
 * which has no human seat and so derives `handicap: null`. Reading the store's
 * `config.luck` there would label a spectator board "very lucky". A null
 * handicap is left out like the sibling labels' unknowns — but a level the
 * ladder can't name is NOT: the engine accepts more levels than the ladder
 * names, and omitting an active handicap would print a line identical to a
 * fair game's, a false claim rather than a missing detail.
 *
 * @param {{ level: number } | null} [handicap] - GameState.config.handicap
 */
const luckLabel = handicap => {
  if (!(handicap?.level >= 1)) return null;
  const level = LUCK_LEVELS.find(entry => entry.id === handicap.level);
  return level ? level.name.toLowerCase() : `luck level ${handicap.level}`;
};

/** The setup describes the current board, including the engine's resolved handicap. */
export function describeSetup(config = {}, handicap = null) {
  const parts = [
    Number.isInteger(config.playerCount) ? `${config.playerCount} players` : null,
    mapSizeLabel(config.mapSize),
    difficultyLabel(config.difficulty),
    luckLabel(handicap),
  ].filter(Boolean);
  return parts.join(' · ');
}

const POSITIONS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth'];

// A reroll can change both the starting territories and the player's place
// in the turn order. Spectators see the color that opens the match.
function StartingSeat({ game, human, colorBlind }) {
  const seat = human ?? game?.turnOrder?.[0];
  const player = game?.players?.[seat];
  if (!player) return null;

  const color = (colorBlind ? COLORBLIND_PLAYER_COLOR_NAMES : PLAYER_COLOR_NAMES)[seat];
  const count = player.territoryCount;
  const position = POSITIONS[game.turnOrder.indexOf(seat)];
  return (
    <div className="preview-seat" aria-live="polite" aria-atomic="true">
      <SeatBadge id={seat} colorBlind={colorBlind} />
      <div>
        <strong>{human === null ? 'AI vs AI' : `You’re ${color}`}</strong>
        <p>
          {human === null
            ? `${color} goes first`
            : `${count} ${count === 1 ? 'territory' : 'territories'} · You go ${position}`}
        </p>
      </div>
    </div>
  );
}

export function MapPreview({ store, onAccept, onReject, onBack, boardRef, settings }) {
  const warnings = useGameStore(store, s => s.aiLoadWarnings);
  const config = useGameStore(store, s => s.config);
  const daily = useGameStore(store, s => s.dailyChallenge);
  const game = useGameStore(store, s => s.gameState);
  const human = useGameStore(store, s => s.humanPlayerIndex);
  const colorBlind = useGameStore(store, s => s.preferences.colorBlindMode);
  const playRef = useRef(null);

  /*
   * Focus Play or Watch once on arrival. Leave focus on New map after
   * rerolling so the player can keep comparing boards with the keyboard.
   */
  useEffect(() => {
    playRef.current?.focus({ preventScroll: true });
  }, []);

  /*
   * Escape is the keyboard twin of the BACK button. KeyboardController stays
   * out of it — that one only acts while `screen === 'playing'`.
   *
   * Listening on `window` rather than `document` is deliberate: the settings
   * dropdown's Escape handler sits on `document`, i.e. strictly earlier in the
   * bubble path, and stops the event there while the dropdown is open — so
   * Escape closes the dropdown without also throwing the player back to the
   * title. `defaultPrevented` is honored too, for any consumer that only
   * cancels the event.
   */
  useEffect(() => {
    if (!onBack) return undefined;
    const handleKey = event => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      onBack();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onBack]);

  const setup = daily ? describeSetup(daily) : describeSetup(config, game?.config?.handicap);

  return (
    <main className="dw-preview" aria-labelledby="preview-heading">
      <div className="preview-layout">
        <header className="preview-header">
          {onBack && (
            <button
              type="button"
              className="preview-back"
              onClick={onBack}
              aria-label="Back to setup"
              title="Back to setup (Esc)"
            >
              <TableIcon name="back" />
              <span>Back</span>
            </button>
          )}
          <h1 id="preview-heading">{daily ? 'Daily Conquest' : 'Map preview'}</h1>
          {settings}
          <div id="preview-setup">
            {daily && `${formatDailyDate(daily.date)} · `}
            {setup}
            {daily?.practice && <span>Practice run · not scored</span>}
          </div>
        </header>
        <div className="dw-preview-map" ref={boardRef} aria-hidden="true" />
        <div className="dw-preview-dock">
          {warnings?.length > 0 && (
            <div className="preview-warnings" role="alert" tabIndex={0}>
              {warnings.map(message => (
                <div key={message}>⚠ {message}</div>
              ))}
            </div>
          )}
          <div className="preview-card">
            <StartingSeat game={game} human={human} colorBlind={colorBlind} />
            <div className="dw-preview-actions">
              {!daily && (
                <button
                  type="button"
                  className="preview-new"
                  onClick={onReject}
                  title="Generate another board with the same setup"
                >
                  <TableIcon name="refresh" />
                  New map
                </button>
              )}
              <button
                type="button"
                className="tt-gold"
                onClick={onAccept}
                ref={playRef}
                aria-describedby="preview-setup"
              >
                {human === null ? 'Watch' : 'Play'}
                <TableIcon name="next" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}
