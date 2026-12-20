/**
 * The New game screen. Keep edits local until the player asks for a preview.
 * The controller remembers that setup so Back can reconstruct it.
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import {
  DEFAULT_MAP_SIZE,
  DEFAULT_LUCK,
  LUCK_LEVELS,
  LUCK_DIFFICULTY,
  MAP_SIZE_PRESETS,
  resolveLuck,
} from '../utils/config.js';
import { DIFFICULTY_MODES, lineupForMode } from '../ai/difficultyModes.js';
import { useGameStore } from './hooks/useGameStore.js';
import { FooterNav } from './menuChrome.jsx';
import { DailyChallengeCard } from './DailyChallengeCard.jsx';
import { SetupArt, MapSizeArt } from './SetupArt.jsx';
import { CustomGameDialog } from './CustomGameDialog.jsx';
import { TableIcon } from './tabletopIcons.jsx';
import './home.css';

const MAP_SIZE_OPTIONS = { small: 'Small', medium: 'Medium', large: 'Large' };
const MODES = [
  ...Object.values(DIFFICULTY_MODES),
  { id: LUCK_DIFFICULTY, name: 'Custom', description: 'Choose your bots and your luck' },
];

function initialLuck({ difficulty, luck }) {
  if (luck == null) return DEFAULT_LUCK;
  if (resolveLuck(difficulty, luck) !== luck) {
    console.warn(
      `TitleScreen: ignoring stored luck rung ${JSON.stringify(luck)}: the stored difficulty is ${JSON.stringify(difficulty)}, and only ${JSON.stringify(LUCK_DIFFICULTY)} plays a rung.`
    );
    return DEFAULT_LUCK;
  }
  if (LUCK_LEVELS.some(level => level.id === luck)) return luck;
  console.warn(
    `TitleScreen: ignoring luck rung ${JSON.stringify(luck)}: not on the LUCK_LEVELS ladder; falling back to Normal.`
  );
  return DEFAULT_LUCK;
}

function Choices({ label, detail, variant, children }) {
  const hintId = `home-${variant}-hint`;
  return (
    <div>
      <div className="home-label">
        <b>{label}</b>
        <span id={hintId} aria-live="polite">
          {detail}
        </span>
      </div>
      <div
        className={`home-choices home-${variant}`}
        role="group"
        aria-label={label}
        aria-describedby={hintId}
      >
        {children}
      </div>
    </div>
  );
}

export function TitleScreen({ store, error, onStart, onNavigate, onRules, onDaily, settings }) {
  const prefs = useGameStore(store, s => s.preferences);
  const config = store.getState().config;
  const [playerCount, setPlayerCount] = useState(config.playerCount ?? 7);
  const [mapSize, setMapSize] = useState(() =>
    Object.hasOwn(MAP_SIZE_OPTIONS, config.mapSize) ? config.mapSize : DEFAULT_MAP_SIZE
  );
  const [difficulty, setDifficulty] = useState(config.difficulty ?? 'standard');
  const [luck, setLuck] = useState(() => initialLuck(config));
  const [customBots, setCustomBots] = useState(config.aiAssignments ?? []);
  const [editing, setEditing] = useState(false);
  const startRef = useRef(null);

  // The control that returned us to setup unmounts on every route back.
  useEffect(() => {
    startRef.current?.focus({ preventScroll: true });
  }, []);

  function selectMode(mode) {
    if (mode.id === LUCK_DIFFICULTY) {
      setEditing(true);
      return;
    }
    setDifficulty(mode.id);
    setLuck(DEFAULT_LUCK);
  }

  function applyCustom(bots, level) {
    setCustomBots(bots);
    setLuck(level);
    setDifficulty(LUCK_DIFFICULTY);
    setEditing(false);
  }

  function preview(spectator) {
    // A stored preset can be shorter than the new player count. Derive it
    // afresh. Custom keeps the actual seats, padding new ones with Default.
    const aiAssignments =
      difficulty === LUCK_DIFFICULTY
        ? Array.from({ length: playerCount }, (_, i) =>
            i === 0 ? null : customBots[i] || 'ai_default'
          )
        : lineupForMode(difficulty, playerCount);
    // The controller ignores luck for spectators but remembers it on Back.
    onStart({ playerCount, spectator, mapSize, difficulty, luck, aiAssignments });
  }

  return (
    <main className="dw-home" data-light={prefs?.theme === 'light' || undefined}>
      <h1 className="sr-only">Dice Wars</h1>
      <div className="home-stage">
        <header className="home-tools">
          {onRules && (
            <button type="button" onClick={onRules} className="home-help" aria-label="How to play">
              <TableIcon name="book" />
              <span>How to play</span>
            </button>
          )}
          {settings}
        </header>
        <div className="home-layout">
          <SetupArt />
          <section className="home-options" aria-labelledby="home-heading">
            <h2 id="home-heading">New game</h2>
            {error && (
              <p role="alert" tabIndex={0}>
                {error}
              </p>
            )}
            <Choices
              label="Players"
              variant="players"
              detail={`You + ${playerCount - 1} ${playerCount === 2 ? 'bot' : 'bots'}`}
            >
              {[2, 3, 4, 5, 6, 7, 8].map(n => (
                <button
                  key={n}
                  type="button"
                  aria-label={`Play with ${n} players`}
                  aria-pressed={n === playerCount}
                  onClick={() => setPlayerCount(n)}
                >
                  {n}
                </button>
              ))}
            </Choices>
            <Choices
              label="Map size"
              variant="sizes"
              detail={`Up to ${MAP_SIZE_PRESETS[mapSize].maxAreas} territories`}
            >
              {Object.entries(MAP_SIZE_OPTIONS).map(([size, label]) => (
                <button
                  key={size}
                  type="button"
                  aria-label={`${label} map`}
                  aria-pressed={size === mapSize}
                  onClick={() => setMapSize(size)}
                >
                  <MapSizeArt size={size} />
                  {label}
                </button>
              ))}
            </Choices>
            <Choices
              label="Difficulty"
              variant="modes"
              detail={
                luck === DEFAULT_LUCK
                  ? 'Fair dice'
                  : LUCK_LEVELS.find(level => level.id === luck).name
              }
            >
              {MODES.map(mode => (
                <button
                  key={mode.id}
                  type="button"
                  aria-label={`${mode.name} difficulty`}
                  title={mode.description}
                  aria-haspopup={mode.id === LUCK_DIFFICULTY ? 'dialog' : undefined}
                  aria-pressed={mode.id === difficulty}
                  onClick={() => selectMode(mode)}
                >
                  {mode.name}
                </button>
              ))}
            </Choices>
            <button
              className="home-primary"
              type="button"
              ref={startRef}
              onClick={() => preview(false)}
            >
              Preview map
              <TableIcon name="next" />
            </button>
          </section>
          {onDaily && <DailyChallengeCard onStart={onDaily} />}
        </div>
        <footer className="home-footer">
          <button
            type="button"
            className="home-spectate"
            onClick={() => preview(true)}
            aria-label="AI vs AI: watch the bots play your setup"
            title="Watch the bots play your setup"
          >
            <TableIcon name="eye" />
            AI vs AI
          </button>
          {onNavigate && <FooterNav onNavigate={onNavigate} />}
        </footer>
      </div>
      {editing && (
        <CustomGameDialog
          playerCount={playerCount}
          assignments={DIFFICULTY_MODES[difficulty]?.lineup ?? customBots}
          luck={luck}
          colorBlind={prefs?.colorBlindMode}
          onApply={applyCustom}
          onClose={() => setEditing(false)}
        />
      )}
    </main>
  );
}
