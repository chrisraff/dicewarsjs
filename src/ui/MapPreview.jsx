/**
 * Review a board before starting. Back edits the setup, New map keeps it
 * and changes the board. Daily Conquest has one fixed board per day.
 *
 * @module ui/MapPreview
 */

import { useEscape, useMountFocus } from './hooks/navigation.js';
import { useGameStore } from './hooks/useGameStore.js';
import { DIFFICULTY_MODES } from '../ai/difficultyModes.js';
import { LUCK_LEVELS } from '../utils/config.js';
import { formatDailyDate } from '../game/dailyChallenge.js';
import { COLORBLIND_PLAYER_COLOR_NAMES, PLAYER_COLOR_NAMES } from '../renderer/constants.js';
import { SeatBadge, TableIcon } from './tabletopIcons.jsx';
import './mapPreview.css';

// Describe the actual handicap. Spectator games retain the saved luck rung
// but always play with fair dice.
function describeSetup({ playerCount, mapSize, difficulty }, handicap) {
  const parts = [];
  if (Number.isInteger(playerCount)) parts.push(`${playerCount} players`);
  if (typeof mapSize === 'string') parts.push(`${mapSize} map`);
  const mode = difficulty === 'custom' ? difficulty : DIFFICULTY_MODES[difficulty]?.name;
  if (mode) parts.push(mode.toLowerCase());
  if (handicap?.level >= 1) {
    const option = LUCK_LEVELS.find(entry => entry.id === handicap.level);
    parts.push(option ? option.name.toLowerCase() : `luck level ${handicap.level}`);
  }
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
  const [warnings, config, daily] = useGameStore(store, s => [
    s.aiLoadWarnings,
    s.config,
    s.dailyChallenge,
  ]);
  const [game, human, colorBlind] = useGameStore(store, s => [
    s.gameState,
    s.humanPlayerIndex,
    s.preferences?.colorBlindMode,
  ]);
  const playRef = useMountFocus();
  useEscape(onBack);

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
