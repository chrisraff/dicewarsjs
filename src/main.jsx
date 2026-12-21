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

async function initRenderer(canvas, store) {
  if (!canvas) {
    console.error('[DiceWars] Canvas element #pixi-canvas not found in DOM');
    store.setState({ error: 'Game canvas not found. Please refresh the page.' });
    return null;
  }
  try {
    return await new GameRenderer(store.getState().preferences).init(canvas);
  } catch (err) {
    console.error('PixiJS renderer failed to initialize:', err);
    store.setState({ error: 'Graphics failed to initialize. Your browser may not support WebGL.' });
    return null;
  }
}

async function main() {
  const preferencesManager = createPreferencesManager();
  const preferences = preferencesManager.getAll();
  const store = createGameStore({ preferences });
  const soundManager = createSoundManager({ enabled: !preferences.muted });

  // Honor the saved palette on first paint, including when WebGL is unavailable.
  applyThemeVars(preferences.theme);
  const canvas = document.getElementById('pixi-canvas');
  const gameRenderer = await initRenderer(canvas, store);
  const controller = createGameController(store, gameRenderer, soundManager, preferencesManager);

  preferencesManager.subscribe(next => {
    const prev = store.getState().preferences;
    store.setState({ preferences: { ...next } });
    if (next.muted !== prev.muted) soundManager.setEnabled(!next.muted);
    if (next.theme !== prev.theme) applyThemeVars(next.theme);
    if (next.boardHints !== prev.boardHints) controller.refreshCandidateHighlights();
  });

  if (gameRenderer) {
    preferencesManager.subscribe(next => gameRenderer.setPreferences(next));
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
    openSharedReplay(store, controller);
  }

  createTitleAttractMode({ store, renderer: gameRenderer, preferencesManager }).attach();
  const keyboard = createKeyboardController(store, controller, gameRenderer);
  if (canvas) {
    canvas.addEventListener(
      'pointerdown',
      createCanvasPointerDown({ renderer: gameRenderer, keyboard, controller, store })
    );

    // The illustrated title hides Pixi. The live boards and bot hubs share the canvas.
    const gameScreens = [...ATTRACT_SCREENS, 'playing', 'gameOver', 'mapPreview', 'replay'];
    function syncCanvas({ screen }, prev) {
      if (screen === prev?.screen) return;
      const shouldShow = gameScreens.includes(screen);
      canvas.style.display = shouldShow ? 'block' : 'none';
      gameRenderer?.setRendering(shouldShow);
      // A hidden canvas reports zero dimensions until it becomes visible again.
      if (shouldShow && prev && !gameScreens.includes(prev.screen)) {
        window.dispatchEvent(new Event('resize'));
      }
    }
    syncCanvas(store.getState());
    store.subscribe(syncCanvas);
  }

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
