/** A private AI game behind the bot hubs. The illustrated title needs no canvas. */
import {
  createGame,
  applyAction,
  isValidAttack,
  runAI,
  ACTION_TYPES,
  GAME_PHASES,
} from '../engine/index.js';
import { resolveMapSize } from '../utils/config.js';
import { AI_STRATEGIES } from '../ai/aiConfig.js';

// Heuristic bots keep the neural weight chunks out of the backdrop.
export const ATTRACT_BOT_IDS = ['ai_default', 'ai_defensive', 'ai_adaptive', 'ai_strategist'];
export const ATTRACT_SCREENS = ['arena', 'tournament', 'onlineLeaderboard'];
export const ATTACK_STEP_MS = 700;
export const END_TURN_STEP_MS = 250;
export const ROUND_RESTART_MS = 6000;

export function createTitleAttractMode({
  store,
  renderer,
  preferencesManager,
  maxActionsPerRound = 1500,
  botLoader = () => Promise.all(ATTRACT_BOT_IDS.map(id => AI_STRATEGIES[id].loader())),
}) {
  let visit = null;
  let timer;
  let state;
  let actionCount;
  let botFns;
  let unsubscribeStore;
  let unsubscribePrefs;

  function schedule(ms) {
    clearTimeout(timer);
    if (
      !visit ||
      !botFns ||
      globalThis.document?.hidden ||
      preferencesManager?.effectiveReducedMotion()
    )
      return;
    timer = setTimeout(tick, ms);
  }

  // Recheck both tab visibility and motion whenever either changes.
  function resume() {
    schedule(ATTACK_STEP_MS);
  }

  function newRound() {
    try {
      // Nobody replays the backdrop. Avoid copying a growing history on every move.
      state = createGame({
        playerCount: 7,
        ...resolveMapSize('medium'),
        recordHistory: false,
        seed: Math.floor(Math.random() * 0xffffffff),
      });
      actionCount = 0;
      renderer.drawMap(state);
    } catch (err) {
      console.error('[TitleAttractMode] map generation failed:', err);
      stop();
      return;
    }
    resume();
  }

  function tick() {
    if (!state) return newRound();

    const before = state;
    const player = state.turnOrder[state.currentPlayerIndex];
    let move;
    try {
      move = runAI(state, botFns[player % botFns.length]);
    } catch (err) {
      console.error('[TitleAttractMode] bot move failed:', err);
    }

    try {
      const attack = move && isValidAttack(state, move.from, move.to);
      state = applyAction(
        state,
        attack
          ? { type: ACTION_TYPES.ATTACK, from: move.from, to: move.to }
          : { type: ACTION_TYPES.END_TURN }
      );
      renderer.update(before, state);
      actionCount++;
      if (state.phase !== GAME_PHASES.GAME_OVER && actionCount < maxActionsPerRound) {
        schedule(attack ? ATTACK_STEP_MS : END_TURN_STEP_MS);
        return;
      }
    } catch (err) {
      console.error('[TitleAttractMode] step failed, regenerating board:', err);
    }

    // Let a completed, stalled or failed board linger before starting over.
    state = null;
    schedule(ROUND_RESTART_MS);
  }

  async function start() {
    if (visit || !renderer?.initialized || !ATTRACT_SCREENS.includes(store.getState().screen))
      return;
    const current = Symbol();
    visit = current;
    try {
      // Only the current visit may install its bots or stop the loop on failure.
      const bots = await (botFns ?? botLoader());
      if (visit !== current) return;
      botFns = bots;
    } catch (err) {
      if (visit !== current) return;
      console.error('[TitleAttractMode] failed to load bots:', err);
      stop();
      return;
    }
    newRound();
  }

  function stop() {
    visit = null;
    clearTimeout(timer);
    state = null;
  }

  function attach() {
    if (unsubscribeStore) return;
    unsubscribeStore = store.subscribe((s, prev) => {
      if (s.screen === prev.screen) return;
      if (ATTRACT_SCREENS.includes(s.screen)) start();
      else stop();
    });
    unsubscribePrefs = preferencesManager?.subscribe(resume);
    globalThis.document?.addEventListener('visibilitychange', resume);
    start();
  }

  function destroy() {
    stop();
    unsubscribeStore?.();
    unsubscribePrefs?.();
    unsubscribeStore = null;
    unsubscribePrefs = null;
    globalThis.document?.removeEventListener('visibilitychange', resume);
  }

  return { start, stop, attach, destroy, isRunning: () => visit !== null };
}
