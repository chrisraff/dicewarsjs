/**
 * Root Application Component
 *
 * Each screen has a fresh error boundary. The bot screens share one persistent
 * navigation bar, so it takes focus on entry but not when switching tabs.
 * Rules can stay open through a game ending. The announcer needs a stable,
 * initially empty live region across every transition (#211).
 *
 * @module ui/App
 */

import './tabletop.css';
import { lazy, Suspense } from 'preact/compat';
import { useLayoutEffect, useRef } from 'preact/hooks';

import { useGameStore } from './hooks/useGameStore.js';
import { ErrorBoundary } from './ErrorBoundary.jsx';
import { TitleScreen } from './TitleScreen.jsx';
import { GameHUD } from './GameHUD.jsx';
import { MapPreview } from './MapPreview.jsx';
import { GameOverScreen } from './GameOverScreen.jsx';
import { QuitConfirm } from './QuitConfirm.jsx';
import { RulesModal } from './RulesModal.jsx';
import { OnlineLeaderboardScreen } from './OnlineLeaderboardScreen.jsx';
import { ReplayViewer } from './ReplayViewer.jsx';
import { SettingsPanel } from './SettingsPanel.jsx';
import { ScreenReaderAnnouncer } from './ScreenReaderAnnouncer.jsx';
import { TopNav } from './menuChrome.jsx';

// Keep the competition UI off the home screen. The bot implementations and
// their policy weights load only when the player starts a worker (#51).
// A failed chunk import is cached. ErrorBoundary offers a reload for that case.
const BotCompetition = lazy(() => import('./BotCompetition.jsx'));
const HUBS = {
  arena: BotCompetition,
  tournament: BotCompetition,
  onlineLeaderboard: OnlineLeaderboardScreen,
};

/** Mode-rail / footer-row tab id → GameController navigation method. */
const NAV_METHODS = {
  title: 'goToTitle',
  arena: 'goToArena',
  tournament: 'goToTournament',
  onlineLeaderboard: 'goToOnlineLeaderboard',
};

function ScreenLoading() {
  return (
    <div className="tt-message">
      <p className="tt-card" aria-live="polite">
        Loading…
      </p>
    </div>
  );
}

// Keep results, open match details and scroll position while a replay borrows
// the canvas. Only the screen that owns the canvas mounts its Settings panel.
function BotHub({ active, watching, prefs, settings, onNavigate, controller }) {
  const trigger = useRef(null);
  const Screen = HUBS[active];
  useLayoutEffect(() => {
    if (!watching && trigger.current) {
      // WebKit can reset an overflow container's scroll offset while hidden.
      const { button, page, scrollTop } = trigger.current;
      button.focus({ preventScroll: true });
      page.scrollTop = scrollTop;
      button.scrollIntoView?.({ block: 'nearest' });
      trigger.current = null;
    }
  }, [watching]);

  function watch(replay, button) {
    const page = button.closest('main');
    trigger.current = { button, page, scrollTop: page.scrollTop };
    // Remember the competition icons when the recording is shared. A
    // regular game's players (including duplicate bots) keep seat icons.
    controller.goToReplay({ ...replay, metadata: { ...replay.metadata, competition: true } });
  }

  return (
    <div className="hub-shell" hidden={watching}>
      <header className="hub-bar">
        <ErrorBoundary>
          <TopNav active={active} animate={prefs?.reducedMotion !== 'on'} onNavigate={onNavigate} />
        </ErrorBoundary>
        {!watching && settings}
      </header>
      <ErrorBoundary key={active}>
        <Suspense fallback={<ScreenLoading />}>
          <Screen screen={active} onViewReplay={watch} colorBlind={prefs?.colorBlindMode} />
        </Suspense>
      </ErrorBoundary>
    </div>
  );
}

export function App({ store, controller, preferencesManager, boardRef, rollRef }) {
  const [screen, error, prefs] = useGameStore(store, s => [s.screen, s.error, s.preferences]);
  const [currentReplay, replayOrigin] = useGameStore(store, s => [s.currentReplay, s.replayOrigin]);

  if (screen === 'replay' && !currentReplay) {
    controller.goToTitle();
    return null;
  }

  const settings = preferencesManager ? (
    <ErrorBoundary>
      <SettingsPanel store={store} preferencesManager={preferencesManager} />
    </ErrorBoundary>
  ) : null;

  const navigate = id => controller[NAV_METHODS[id]]();
  const watching = screen === 'replay';
  const hub = watching ? replayOrigin : screen;

  const content = (() => {
    if (screen === 'title') {
      return (
        <TitleScreen
          store={store}
          error={error}
          settings={settings}
          onStart={controller.startNewGame}
          onDaily={controller.startDailyGame}
          onNavigate={navigate}
          onRules={controller.openRules}
        />
      );
    }

    if (HUBS[screen]) return null;

    if (screen === 'replay') {
      return (
        <ReplayViewer
          replay={currentReplay}
          settings={settings}
          boardRef={boardRef}
          colorBlind={prefs?.colorBlindMode}
          onStateChange={controller.updateReplayBoard}
          onBack={controller.goBackFromReplay}
        />
      );
    }

    if (screen === 'mapPreview') {
      return (
        <MapPreview
          store={store}
          settings={settings}
          boardRef={boardRef}
          onAccept={controller.acceptMap}
          onReject={controller.rejectMap}
          onBack={controller.goToTitle}
        />
      );
    }

    if (screen === 'gameOver') {
      return (
        <div className="tt-screen">
          <div className="tt-corner-settings">{settings}</div>
          <GameOverScreen
            store={store}
            onTitle={controller.goToTitle}
            onHistory={currentReplay && controller.viewGameReplay}
            onSpectate={controller.startSpectate}
            onRules={controller.openRules}
            onRetry={controller.retryGame}
            onSubmitScore={controller.submitDailyScore}
          />
        </div>
      );
    }

    // screen === 'playing'
    return (
      <div className="tt-screen">
        <GameHUD
          store={store}
          controller={controller}
          settings={settings}
          boardRef={boardRef}
          rollRef={rollRef}
        />
        <QuitConfirm
          store={store}
          onOpen={controller.openQuitConfirm}
          onCancel={controller.closeQuitConfirm}
          onConfirm={controller.goToTitle}
        />
      </div>
    );
  })();

  return (
    <>
      <ErrorBoundary>
        <RulesModal store={store} onClose={controller.closeRules} />
      </ErrorBoundary>
      <ErrorBoundary>
        <ScreenReaderAnnouncer store={store} />
      </ErrorBoundary>
      {HUBS[hub] && (
        <BotHub
          active={hub}
          watching={watching}
          prefs={prefs}
          settings={settings}
          onNavigate={navigate}
          controller={controller}
        />
      )}
      {content && <ErrorBoundary key={screen}>{content}</ErrorBoundary>}
    </>
  );
}
