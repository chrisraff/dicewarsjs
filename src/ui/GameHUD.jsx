import { visibleBoard } from '../store/GameStore.js';
import { useGameStore } from './hooks/useGameStore.js';
import { formatDailyDate } from '../game/dailyChallenge.js';
import { BoardFocus } from './BoardFocus.jsx';
import { GameOverlay } from './GameOverlay.jsx';
import { SupplyStatus } from './SupplyStatus.jsx';
import { TableIcon } from './tabletopIcons.jsx';

function Header({ round, daily, settings, controller }) {
  return (
    <header className="tt-head">
      {settings}
      <h1 className="tt-brand" aria-label="Dice Wars">
        <button
          type="button"
          className="tt-home"
          aria-label="Dice Wars, return home"
          aria-haspopup="dialog"
          title="Return home (Esc)"
          onClick={() => controller.openQuitConfirm()}
        >
          <span className="tt-logo" aria-hidden="true">
            <span>Dice</span>
            <span>Wars</span>
          </span>
        </button>
      </h1>
      <div className="tt-round">
        {daily && (
          <span className="tt-daily">
            Daily · {formatDailyDate(daily.date)}
            {daily.practice && ' · Practice'}
          </span>
        )}
        Round {round}
      </div>
      <button
        type="button"
        aria-label="Rules: how to play"
        title="How to play"
        className="tt-rules"
        onClick={() => controller.openRules()}
      >
        <TableIcon name="book" />
        <span>How to play</span>
      </button>
    </header>
  );
}

export function GameHUD({ store, controller, settings, boardRef, rollRef }) {
  const game = useGameStore(store, visibleBoard);
  const names = useGameStore(store, s => s.playerNames);
  const human = useGameStore(store, s => s.humanPlayerIndex);
  const prefs = useGameStore(store, s => s.preferences);
  const daily = useGameStore(store, s => s.dailyChallenge);
  const difficulty = useGameStore(store, s => s.config.difficulty);
  const awaiting = useGameStore(store, s => s.awaitingInput);
  const group = useGameStore(store, s => s.supplyGroup);
  const preview = useGameStore(store, s => s.attackPreview);
  const reinforcing = useGameStore(store, s => s.reinforcingPlayer);
  if (!game) return null;

  const current = game.turnOrder[game.currentPlayerIndex];
  const canAct = current === human && awaiting !== null;
  const attack = group ? null : preview;
  return (
    <main
      className="dw-table"
      aria-label="Game"
      data-light={prefs.theme === 'light' || undefined}
      data-wong={prefs.colorBlindMode || undefined}
      data-daily={Boolean(daily) || undefined}
    >
      <Header
        round={(game.turnNumber ?? 0) + 1}
        daily={daily}
        settings={settings}
        controller={controller}
      />
      {/* The canvas sits behind the HUD. Its transform follows this exact box. */}
      <div className="tt-map" ref={boardRef} aria-hidden="true" />
      <BoardFocus store={store} onSelect={id => controller.handleTerritoryClick(id)} />
      <GameOverlay
        rollRef={rollRef}
        store={store}
        controller={controller}
        game={game}
        names={names}
        current={current}
        human={human}
        prefs={prefs}
        awaiting={awaiting}
        pendingAttack={preview}
        group={group}
        reinforcingSeat={reinforcing}
      />
      <SupplyStatus
        game={game}
        names={names}
        current={current}
        human={human}
        colorBlind={prefs.colorBlindMode}
        difficulty={daily?.difficulty ?? difficulty}
        target={attack?.defender}
        group={group}
        onToggle={canAct ? controller.toggleLargestGroup : undefined}
      />
    </main>
  );
}
