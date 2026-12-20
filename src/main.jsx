/**
 * Application Entry Point
 *
 * Initializes PixiJS renderer, GameStore, GameController, and Preact UI.
 */

import { render } from 'preact';
import { App } from './ui/App.jsx';
import { GameRenderer } from './renderer/GameRenderer.js';
import { createGameStore } from './store/GameStore.js';
import { createGameController } from './controller/GameController.js';
import { openSharedReplay } from './controller/sharedReplay.js';
import { createTitleAttractMode, ATTRACT_SCREENS } from './controller/TitleAttractMode.js';
import { createSoundManager } from './audio/SoundManager.js';
import { createPreferencesManager } from './store/PreferencesManager.js';
import { createKeyboardController } from './controller/KeyboardController.js';
import { createCanvasPointerDown } from './controller/canvasPointer.js';
import { applyThemeVars } from './ui/applyThemeVars.js';
import { fitViewport } from './ui/fitViewport.js';

async function main() {
  // Create the shared store
  const preferencesManager = createPreferencesManager();
  const store = createGameStore({
    preferences: preferencesManager.getAll(),
  });

  // Sync preferences → store
  preferencesManager.subscribe(prefs => {
    store.setState({ preferences: { ...prefs } });
  });

  // Initialize sound manager (loadAll deferred to first user interaction)
  const soundManager = createSoundManager({
    volume: 0.5,
    enabled: !preferencesManager.get('muted'),
  });

  // Sync muted preference → sound manager
  preferencesManager.subscribe(prefs => {
    soundManager.setEnabled(!prefs.muted);
  });

  /*
   * Apply the DOM theme as CSS variables (+ page background) up front and on
   * every change. Done independently of the renderer so the UI overlay stays
   * themed even if WebGL initialization fails, and so the saved theme is
   * honored on first paint rather than only after the first toggle.
   */
  applyThemeVars(preferencesManager.get('theme'));
  preferencesManager.subscribe(prefs => applyThemeVars(prefs.theme));

  // Initialize PixiJS renderer
  let gameRenderer = null;
  const canvas = document.getElementById('pixi-canvas');
  if (canvas) {
    try {
      gameRenderer = new GameRenderer();
      await gameRenderer.init(canvas);
    } catch (err) {
      gameRenderer = null;
      console.error('PixiJS renderer failed to initialize:', err);
      store.setState({
        error: 'Graphics failed to initialize. Your browser may not support WebGL.',
      });
    }
  } else {
    console.error('[DiceWars] Canvas element #pixi-canvas not found in DOM');
    store.setState({
      error: 'Game canvas not found. Please refresh the page.',
    });
  }

  // Sync preferences → renderer (theme and color-blind mode)
  if (gameRenderer) {
    gameRenderer.setTheme(preferencesManager.get('theme'));
    gameRenderer.setColorBlindMode(preferencesManager.get('colorBlindMode'));
    gameRenderer.setDiceDisplayMode(preferencesManager.get('diceDisplayMode'));

    preferencesManager.subscribe(prefs => {
      gameRenderer.setTheme(prefs.theme);
      gameRenderer.setColorBlindMode(prefs.colorBlindMode);
      gameRenderer.setDiceDisplayMode(prefs.diceDisplayMode);
    });

    // A preview changes the guide layer only. The controller owns legal moves.
    store.subscribe((state, prev) => {
      if (
        state.attackPreview !== prev.attackPreview ||
        state.supplyGroup !== prev.supplyGroup ||
        state.preferences.showConnections !== prev.preferences.showConnections
      ) {
        gameRenderer.setAttackPreview(
          state.attackPreview,
          state.supplyGroup,
          state.preferences.showConnections !== 'off'
        );
      }
    });
  }

  const controller = createGameController(store, gameRenderer, soundManager, preferencesManager);
  if (gameRenderer) openSharedReplay(store, controller);

  /*
   * Board hints are gated on a preference, so toggling it mid-game has to reach
   * the board immediately — the controller only recomputes at its own game-loop
   * seams, none of which a settings click passes through. Gated on the key
   * actually changing, since every theme/sound/speed click notifies here too.
   * The refresh is idempotent, so calling it at any moment is safe.
   */
  let lastBoardHints = preferencesManager.get('boardHints');
  preferencesManager.subscribe(prefs => {
    if (prefs.boardHints === lastBoardHints) return;
    lastBoardHints = prefs.boardHints;
    controller.refreshCandidateHighlights();
  });

  /*
   * Background AI game behind the bot-hub screens (ATTRACT_SCREENS).
   * Owns a private engine state (never touches store.gameState) and runs only
   * on those screens, so it can't fight the controller for the renderer.
   */
  createTitleAttractMode({ store, renderer: gameRenderer, preferencesManager }).attach();

  /*
   * Enable keyboard navigation (the returned destroy() is for cleanup, not
   * needed in an SPA). Created before the canvas listener below, which asks it
   * to keep the keyboard's position on a clicked territory.
   */
  const keyboard = createKeyboardController(store, controller, gameRenderer);

  // Wire canvas clicks to the controller (the listener's own reasoning, and its
  // tests, live in controller/canvasPointer.js)
  if (canvas) {
    canvas.addEventListener(
      'pointerdown',
      createCanvasPointerDown({ renderer: gameRenderer, keyboard, controller, store })
    );
  }

  /*
   * The illustrated title has its own backdrop. Show PixiJS for the live
   * boards on the bot hubs and for the player's game and replays.
   */
  if (canvas) {
    const gameScreens = [...ATTRACT_SCREENS, 'playing', 'gameOver', 'mapPreview', 'replay'];
    function syncCanvas({ screen }, prev) {
      if (screen === prev?.screen) return;
      const shouldShow = gameScreens.includes(screen);
      canvas.style.display = shouldShow ? 'block' : 'none';
      gameRenderer?.setRendering(shouldShow);
      // Canvas reports 0 dimensions while display:none; force PixiJS to recalculate on transition
      if (shouldShow && prev && !gameScreens.includes(prev.screen)) {
        window.dispatchEvent(new Event('resize'));
      }
    }
    syncCanvas(store.getState());
    store.subscribe(syncCanvas);
  }

  // Mount Preact UI
  const appRoot = document.getElementById('app');
  if (appRoot) {
    fitViewport(appRoot);
    render(
      <App
        store={store}
        controller={controller}
        preferencesManager={preferencesManager}
        boardRef={gameRenderer && (element => gameRenderer.setBoardViewport(element))}
        rollRef={gameRenderer && (element => gameRenderer.setRollViewport(element))}
      />,
      appRoot
    );
  }
}

main().catch(err => {
  console.error('[DiceWars] Fatal initialization error:', err);
  const appRoot = document.getElementById('app');
  if (appRoot) {
    appRoot.innerHTML =
      '<main class="tt-message" role="alert"><div class="tt-card">' +
      '<p>Couldn’t start Dice Wars.</p><p>Reload the page to try again.</p>' +
      '<button type="button" class="tt-button tt-gold">Reload</button></div></main>';
    appRoot.querySelector('button').addEventListener('click', () => window.location.reload());
  }
});
