/** Orchestrate the browser game, publishing immutable engine states to the UI. */
import {
  createGame,
  applyAction,
  runAI,
  getValidMoves,
  isValidAttack,
  MAX_GAME_TURNS,
  MAX_MOVES_PER_TURN,
  MAX_CONSECUTIVE_INVALID,
  ACTION_TYPES,
  GAME_PHASES,
} from '../engine/index.js';
import { getAIById, getAIImplementation } from '../ai/aiConfig.js';
import { createReplayFromState } from '../arena/replayFormat.js';
import { getCommunityBotList, loadCommunityBot } from '../arena/communityBots.js';
import { adaptModernBot } from '../arena/modernBotAdapter.js';
import {
  EMPTY_SELECTION,
  ABANDONED_MATCH_STATE,
  HUMAN_PLAYER_NAME,
  playerName,
} from '../store/GameStore.js';
import { ATTRACT_SCREENS } from './TitleAttractMode.js';
import { resolveMapSize, luckToHandicap, resolveLuck } from '../utils/config.js';
import { getAttackPreview, getLargestGroup } from '../game/attackPreview.js';
import { createDailyChallenge } from '../game/dailyChallenge.js';
import { createMatchJournal, recordMatchStep, finishMatchJournal } from '../game/matchJournal.js';
import {
  readDailyRecord,
  recordDailyPractice,
  saveDailyOfficial,
  saveDailySubmission,
} from '../store/dailyRecords.js';
import { leaderboardError, normalizeName, submitDailyResult } from '../game/dailyLeaderboard.js';

const COMMUNITY_PREFIX = 'community:';
const TURN_FAILURE_MESSAGE = 'An error occurred. Returning to title screen.';
const INVALID_LUCK_MESSAGE = "That luck setting isn't available. Pick another and try again.";

export { MAX_GAME_TURNS };

/** Label the seat with the bot that actually loaded, including fallbacks. */
async function loadSeat(aiId, seat) {
  if (!aiId) return { fn: null, name: HUMAN_PLAYER_NAME };
  const community = aiId.startsWith(COMMUNITY_PREFIX);
  const id = community ? aiId.slice(COMMUNITY_PREFIX.length) : aiId;
  const strategy = community ? null : getAIById(id);
  try {
    if (community) {
      const fn = adaptModernBot(loadCommunityBot(id), aiId);
      return { fn, name: getCommunityBotList().find(bot => bot.id === id)?.name ?? id };
    }
    if (strategy.id !== id) {
      console.warn(
        `[GameController] Unknown AI id "${id}" for player ${seat}, substituting ai_default.`
      );
    }
    return { fn: await getAIImplementation(id), name: strategy.name };
  } catch (err) {
    console.error(
      `Failed to load AI "${aiId}" for player ${seat}, falling back to ai_default:`,
      err
    );
    const chosen = community ? `community bot "${id}"` : `"${strategy.name}"`;
    const { name } = getAIById('ai_default');
    const warning = `Player ${seat + 1}: ${chosen} could not load. Using ${name} instead.`;
    try {
      return { fn: await getAIImplementation('ai_default'), name, warning };
    } catch (cause) {
      throw new Error(
        `Cannot load any AI for player ${seat}: both "${aiId}" and "ai_default" failed`,
        { cause }
      );
    }
  }
}

/**
 * Create a game controller.
 *
 * @param {Object} store - GameStore instance from createGameStore()
 * @param {import('../renderer/GameRenderer.js').GameRenderer | null} renderer
 * @param {Object | null} soundManager - Optional sound manager
 * @param {Object | null} [preferencesManager] - Optional PreferencesManager for motion and board controls
 * @returns {Object} GameController public API
 */
export function createGameController(store, renderer, soundManager, preferencesManager) {
  // An offer belongs to exactly one immutable engine state, even if the same
  // move is legal on a later board. Discarding it releases the board as well.
  const previewBoards = new WeakMap();
  /** @type {(Function | null)[]} AI functions per player index (null = human) */
  let aiFunctions = [];
  /** @type {number | null} Game start that owns the active AI turn. */
  let aiTurnStartId = null;
  /** @type {import('../engine/types.js').GameState | null} Last state drawn by the replay viewer */
  let replayRenderedState = null;
  // Every replay frame opened from game over sets this, since it draws over
  // the live board. Keep it until a full draw of that board succeeds.
  let liveBoardNeedsRedraw = false;
  // A pending turn and every awaited animation belong to just one gameStartId.
  let nextTurnTimer = null;
  let gameStartId = 0;
  let lastGameSetup = null;

  function clearNextTurnTimer() {
    clearTimeout(nextTurnTimer);
    nextTurnTimer = null;
  }

  // Statistics are best-effort. A failed sample must not end the game.
  function stepJournal(before, after) {
    const journal = store.getState().matchJournal;
    try {
      return recordMatchStep(journal, before, after);
    } catch (err) {
      console.error('[GameController] Match journal step failed:', err);
      return journal;
    }
  }

  /** Close the journal at the human's result, with the same guarantee. */
  function closeJournal(journal, state) {
    try {
      return finishMatchJournal(journal, state);
    } catch (err) {
      console.error('[GameController] Match journal finish failed:', err);
      return journal;
    }
  }

  function buildGameReplay(state) {
    try {
      const { playerNames } = store.getState();
      const bots = Array.from({ length: state.config.playerCount }, (_, i) =>
        playerName(playerNames, i)
      );
      return createReplayFromState(state, {
        bots,
        winner: state.winner,
        turnCount: state.turnNumber,
      });
    } catch (err) {
      console.error('[GameController] Failed to build game replay:', err);
      return null;
    }
  }

  /**
   * Start an ordinary or daily match. Retry skips preview and reuses the accepted seed.
   * @param {Object} config
   * @param {number} config.playerCount
   * @param {boolean} config.spectator
   * @param {string} [config.mapSize]
   * @param {(string | null)[]} [config.aiAssignments] - One bot id per seat, null for human.
   * @param {string} [config.difficulty]
   * @param {number} [config.luck] - Custom only. 0 = Normal, 1 = Lucky, 2 = Very lucky.
   * @param {number} [config.seed]
   * @param {Object | null} [challenge] - Daily recipe with its practice flag.
   * @param {Object} [options]
   * @param {boolean} [options.skipPreview]
   */
  async function startNewGame(config, challenge = null, { skipPreview = false } = {}) {
    liveBoardNeedsRedraw = false;
    const startId = ++gameStartId;
    clearNextTurnTimer();
    // Keep the previous lineup on its result card until the replacement loads.
    const replacingSelection = store.getState().selectedFrom != null;
    store.setState({ error: null, aiLoadWarnings: [], ...EMPTY_SELECTION, awaitingInput: null });
    if (replacingSelection) renderer?.hexGrid?.clearSelectionHighlights();

    // A failed graphics initialization leaves the title usable. Keep Preview map
    // from transitioning to a blank, unfocusable board in that case.
    if (!renderer?.initialized) {
      store.setState({ error: 'Cannot start game: graphics engine not available.' });
      return;
    }

    // Preload on the first user gesture for browsers with autoplay restrictions.
    soundManager?.loadAll?.().catch(err => console.warn('Sound preload failed:', err));

    const { playerCount, spectator } = config;
    const saved = store.getState().config;
    const mapSize = config.mapSize ?? saved.mapSize;
    const aiAssignments = config.aiAssignments ?? saved.aiAssignments;
    const difficulty = config.difficulty ?? saved.difficulty;
    const luck = resolveLuck(difficulty, config.luck ?? saved.luck);
    const humanPlayerIndex = spectator ? null : 0;
    // Check before persisting. Spectators keep the chosen luck but never get a handicap.
    let handicap;
    try {
      handicap = luckToHandicap(luck, humanPlayerIndex);
    } catch (err) {
      console.error('[GameController] Cannot start game: invalid luck setting', err);
      return leaveMatch(INVALID_LUCK_MESSAGE);
    }

    const setup = { playerCount, mapSize, aiAssignments, difficulty, luck };
    store.setState({
      // Keep ordinary setup intact through a Daily Conquest detour.
      ...(!challenge && { config: { ...saved, ...setup } }),
      humanPlayerIndex,
    });

    try {
      const lineup = [...aiAssignments];
      // Fetch independent models together. Promise.all keeps names and warnings in seat order.
      const seats = await Promise.all(
        Array.from({ length: playerCount }, (_, i) =>
          loadSeat(lineup[i] || (spectator ? 'ai_default' : null), i)
        )
      );
      if (startId !== gameStartId) return;
      aiFunctions = seats.map(seat => seat.fn);

      const gameState = createGame({
        playerCount,
        ...resolveMapSize(mapSize),
        handicap,
        ...(config.seed !== undefined && { seed: config.seed }),
      });

      lastGameSetup = {
        ...setup,
        spectator,
        aiAssignments: lineup,
        seed: gameState.config.seed,
      };

      store.setState({
        ...ABANDONED_MATCH_STATE,
        gameState,
        screen: 'mapPreview',
        aiLoadWarnings: seats.map(seat => seat.warning).filter(Boolean),
        playerNames: seats.map(seat => seat.name),
        dailyChallenge: challenge,
        matchJournal: createMatchJournal(gameState, humanPlayerIndex),
      });
      renderer.hexGrid?.clearFocusHighlight();
      renderer.drawMap(gameState);
    } catch (err) {
      if (startId !== gameStartId) return;
      console.error('Failed to start new game:', err);
      return leaveMatch('Failed to start game. Please try again.');
    }

    // Keep the first turn outside the catch for setup failures.
    if (skipPreview) acceptMap();
  }

  // Check storage on every attempt. Another tab may already have scored this board.
  function isPracticeBoard(id) {
    return !!readDailyRecord(id).record?.official;
  }

  async function startDailyGame(date) {
    let challenge;
    try {
      challenge = createDailyChallenge(date);
    } catch (err) {
      console.error('[GameController] Cannot start Daily Conquest:', err);
      return leaveMatch("That daily board isn't available. Please try again.");
    }
    await startNewGame(challenge, { ...challenge, practice: isPracticeBoard(challenge.id) });
  }

  function retryGame() {
    const { screen, dailyChallenge } = store.getState();
    if (screen !== 'gameOver' || !lastGameSetup) {
      // The card always offers the button; a no-op here would look like a dead one.
      console.warn('[GameController] retryGame ignored: no finished game to repeat');
      return;
    }
    const challenge = dailyChallenge
      ? { ...dailyChallenge, practice: isPracticeBoard(dailyChallenge.id) }
      : null;
    return startNewGame(lastGameSetup, challenge, { skipPreview: true });
  }

  /** Accept the current map and start playing. */
  function acceptMap() {
    store.setState({ screen: 'playing' });
    startTurn();
  }

  /** Reject the current map and generate a new one. */
  async function rejectMap() {
    const { config, humanPlayerIndex, dailyChallenge } = store.getState();
    if (dailyChallenge) {
      console.warn('[GameController] rejectMap ignored: daily boards cannot be rerolled');
      return;
    }

    // NEW MAP changes only the seed. Keep the same size, lineup and handicap.
    const { playerCount, mapSize, difficulty, luck } = config;
    let handicap;
    try {
      handicap = luckToHandicap(resolveLuck(difficulty, luck), humanPlayerIndex);
    } catch (err) {
      console.error('[GameController] Cannot regenerate map: invalid luck setting', err);
      return leaveMatch(INVALID_LUCK_MESSAGE);
    }

    let gameState;
    try {
      gameState = createGame({ playerCount, ...resolveMapSize(mapSize), handicap });
    } catch (err) {
      console.error('Failed to regenerate map:', err);
      return leaveMatch('Map generation failed. Please try again.');
    }

    if (lastGameSetup) lastGameSetup.seed = gameState.config.seed;
    store.setState({
      ...EMPTY_SELECTION,
      gameState,
      matchJournal: createMatchJournal(gameState, humanPlayerIndex),
    });
    renderer?.drawMap(gameState);
  }

  function goToTitle() {
    leaveMatch(null);
  }

  /** Invalidate pending bots, turns and animations before reusing the board. */
  function leaveMatch(error) {
    gameStartId++;
    clearNextTurnTimer();
    replayRenderedState = null;
    liveBoardNeedsRedraw = false;
    // Publish the title first, even if cleanup of a failed renderer also throws.
    store.setState({
      ...ABANDONED_MATCH_STATE,
      screen: 'title',
      playerNames: [],
      error,
    });
    try {
      renderer?.battle?.cancel();
      renderer?.hexGrid?.clearHighlights();
    } catch (err) {
      console.error('[GameController] Clearing the board after leaving a match failed:', err);
    }
  }

  function openQuitConfirm() {
    if (store.getState().screen !== 'playing') return;
    store.setState({ quitConfirmOpen: true });
  }

  /** Dismiss the quit confirm, leaving the game exactly as it was. */
  function closeQuitConfirm() {
    store.setState({ quitConfirmOpen: false });
  }

  // Rules stay open when a game finishes under the dialog. Quit confirmation closes.
  function openRules() {
    store.setState({ rulesOpen: true });
  }

  /** Dismiss the reference card. */
  function closeRules() {
    store.setState({ rulesOpen: false });
  }

  // All menu routes retire pending turns, including a reinforcement still in flight.
  function openMenu(screen, extra) {
    gameStartId++;
    clearNextTurnTimer();
    store.setState({ screen, reinforcingPlayer: null, ...extra });
  }

  function goToReplay(replay) {
    replayRenderedState = null;
    const { screen } = store.getState();
    const replayOrigin = ATTRACT_SCREENS.includes(screen) ? screen : null;
    openMenu('replay', { currentReplay: replay, replayOrigin });
  }

  function startTurn() {
    const { gameState: state, humanPlayerIndex } = store.getState();
    if (!state || state.phase === GAME_PHASES.GAME_OVER) {
      store.setState({ screen: 'gameOver', ...EMPTY_SELECTION, awaitingInput: null });
      return;
    }

    const currentPlayerId = state.turnOrder[state.currentPlayerIndex];
    if (currentPlayerId === humanPlayerIndex) {
      store.setState({ awaitingInput: 'selectFrom' });
      refreshCandidateHighlights();
      soundManager?.play('myturn');
    } else {
      refreshCandidateHighlights(); // clears: no hints on an AI's turn
      runAITurn(currentPlayerId);
    }
  }

  /**
   * Run a full AI turn step-by-step for animation.
   * @param {number} playerId
   */
  async function runAITurn(playerId) {
    const startId = gameStartId;
    if (aiTurnStartId === startId) return;
    aiTurnStartId = startId;
    try {
      await playAITurn(playerId, startId);
    } catch (err) {
      // startTurn drops this promise; the turn change the loop ends with is included.
      failTurn(err, startId, 'AI turn');
    } finally {
      // A previous match can finish a celebration while the next match is
      // already rolling. Only the owner can release the current turn.
      if (aiTurnStartId === startId) aiTurnStartId = null;
    }
  }

  async function playAITurn(playerId, startId) {
    const aiFunc = aiFunctions[playerId];
    if (!aiFunc) return endTurn();

    let state = store.getState().gameState;
    let invalidCount = 0;

    for (let i = 0; i < MAX_MOVES_PER_TURN; i++) {
      let move;
      try {
        move = runAI(state, aiFunc);
      } catch (err) {
        console.error(`AI move failed for player ${playerId}:`, err);
        break;
      }

      if (!move) break; // AI ends its turn

      if (!isValidAttack(state, move.from, move.to)) {
        invalidCount++;
        if (invalidCount >= MAX_CONSECUTIVE_INVALID) {
          console.warn(
            `AI player ${playerId} force-stopped: ${invalidCount} consecutive invalid moves`
          );
          break;
        }
        continue;
      }

      const before = state;
      try {
        state = applyAction(before, { type: ACTION_TYPES.ATTACK, from: move.from, to: move.to });
      } catch (err) {
        console.error('AI attack action failed:', err);
        break;
      }

      invalidCount = 0;
      await showBattle(before, state, move, true);
      if (!revealBattle(before, state, startId, true)) return;

      const { humanPlayerIndex } = store.getState();
      if (
        state.phase === GAME_PHASES.GAME_OVER ||
        (humanPlayerIndex !== null && state.players[humanPlayerIndex]?.eliminated)
      ) {
        return triggerGameOver(state);
      }
    }
    if (startId === gameStartId) return endTurn();
  }

  // Read the manager directly so a change takes effect even before main.jsx
  // updates the store's mirror. Both board options default to on.
  function boardOptionEnabled(storeState, key) {
    const value = preferencesManager ? preferencesManager.get(key) : storeState.preferences?.[key];
    return value !== 'off';
  }

  /** Get the visible hints from this turn's legal moves, or null when hidden. */
  function computeCandidateAreas(storeState, moves) {
    if (!moves || storeState.supplyGroup || !boardOptionEnabled(storeState, 'boardHints'))
      return null;

    if (storeState.awaitingInput === 'selectTo') {
      return moves.filter(m => m.from === storeState.selectedFrom).map(m => m.to);
    }
    return [...new Set(moves.map(m => m.from))];
  }

  /**
   * Single writer of the board hints. Run after clearing the selection layer,
   * which also clears the hints. Source selection can reuse the list it just
   * checked. A fresh query everywhere else keeps hints and legality in sync.
   *
   * The no-moves prompt uses that same list even when hints are hidden. A
   * player with hints turned off still needs to know when a turn is spent.
   */
  function refreshCandidateHighlights(knownMoves) {
    const storeState = store.getState();
    const { gameState, humanPlayerIndex, awaitingInput } = storeState;
    const humanChoosing =
      gameState &&
      humanPlayerIndex != null &&
      awaitingInput != null &&
      gameState.turnOrder[gameState.currentPlayerIndex] === humanPlayerIndex;
    const moves = humanChoosing ? (knownMoves ?? getValidMoves(gameState)) : null;
    const candidates = computeCandidateAreas(storeState, moves);
    const noValidMoves = moves?.length === 0;
    // A no-op write still notifies every subscriber on each AI turn.
    if (
      candidates !== null ||
      storeState.candidateAreas !== null ||
      noValidMoves !== storeState.noValidMoves
    ) {
      store.setState({ candidateAreas: candidates, noValidMoves });
    }

    if (!renderer?.hexGrid) return;
    if (candidates?.length) {
      const kind = awaitingInput === 'selectTo' ? 'target' : 'attacker';
      renderer.hexGrid.setCandidateHighlights(candidates, kind);
    } else {
      renderer.hexGrid.clearCandidateHighlights();
    }
  }

  /**
   * Shared by board clicks and the actions in the preview. A click outside the
   * settings dropdown still lands on the board as it closes (#211 item 8).
   */
  function canUseBoard(s) {
    const state = s.gameState;
    return (
      s.screen === 'playing' &&
      state?.phase === GAME_PHASES.PLAYING &&
      s.humanPlayerIndex != null &&
      state.turnOrder[state.currentPlayerIndex] === s.humanPlayerIndex &&
      (s.awaitingInput === 'selectFrom' || s.awaitingInput === 'selectTo') &&
      s.animationPhase === 'idle' &&
      !s.quitConfirmOpen &&
      !s.rulesOpen
    );
  }

  /** A roll, reinforcement or celebration can finish after the next game starts. */
  function stillPlaying(state, startId) {
    const current = store.getState();
    return startId === gameStartId && current.screen === 'playing' && current.gameState === state;
  }

  // Callers may drop their promises. Only bounce the game that owned the failed turn.
  function failTurn(err, startId, step) {
    if (startId !== gameStartId || store.getState().screen !== 'playing') {
      console.error(`[GameController] ${step} failed after its game ended:`, err);
      return;
    }
    console.error(`[GameController] ${step} failed, returning to title:`, err);
    leaveMatch(TURN_FAILURE_MESSAGE);
  }

  /** Drop a cancelled or rejected attack, preserving the keyboard cursor. */
  function resetSelection() {
    store.setState({ ...EMPTY_SELECTION, awaitingInput: 'selectFrom' });
    renderer?.hexGrid?.clearSelectionHighlights();
    // Clear first, since the selection clear also takes the hints down.
    refreshCandidateHighlights();
  }

  /**
   * Inspect reinforcements without spending the pending move. While the group
   * is up it is the only board overlay apart from the keyboard cursor.
   */
  function toggleLargestGroup() {
    const s = store.getState();
    if (!canUseBoard(s)) return false;

    if (s.supplyGroup) {
      store.setState({ supplyGroup: null });
      if (s.selectedFrom != null) renderer?.hexGrid?.setHighlight('from', s.selectedFrom);
      if (s.selectedTo != null) renderer?.hexGrid?.setHighlight('to', s.selectedTo);
    } else {
      const group = getLargestGroup(s.gameState.areas, s.humanPlayerIndex);
      if (!group.ids.length) return false;
      renderer?.hexGrid?.clearSelectionHighlights();
      store.setState({ supplyGroup: group });
    }
    refreshCandidateHighlights();
    return true;
  }

  /**
   * Escape, water and Clear dismiss the group first, then the whole attack.
   * Return true only when Escape should be consumed before the quit dialog.
   */
  function cancelSelection() {
    const s = store.getState();
    if (!canUseBoard(s)) return false;
    if (s.supplyGroup) return toggleLargestGroup();
    if (s.awaitingInput !== 'selectTo') return false;
    resetSelection();
    return true;
  }

  /**
   * Choose a source, preview a target or confirm the current preview.
   * @param {number} areaId - Territory under the pointer, or 0 for water.
   */
  function handleTerritoryClick(areaId) {
    if (areaId === 0) {
      cancelSelection();
      return;
    }

    const s = store.getState();
    if (!canUseBoard(s) || s.supplyGroup) return;
    const state = s.gameState;
    const area = state.areas[areaId];
    if (!area) return;

    if (area.owner === s.humanPlayerIndex) {
      // Both source and target legality come from the engine, even without hints.
      const moves = getValidMoves(state);
      if (!moves.some(move => move.from === areaId)) return;
      store.setState({ ...EMPTY_SELECTION, selectedFrom: areaId, awaitingInput: 'selectTo' });
      renderer?.hexGrid?.clearSelectionHighlights();
      renderer?.hexGrid?.setHighlight('from', areaId);
      refreshCandidateHighlights(moves);
    } else {
      if (s.awaitingInput !== 'selectTo') return;
      if (areaId === s.selectedTo) {
        if (boardOptionEnabled(s, 'rollOnReselect')) return confirmAttack();
        return;
      }
      const preview = getAttackPreview(state, s.selectedFrom, areaId);
      if (!preview) return;
      previewBoards.set(preview, state);
      store.setState({ selectedTo: areaId, attackPreview: preview });
      renderer?.hexGrid?.setHighlight('to', areaId);
    }
    soundManager?.play('click');
  }

  /** Roll only the move the player reviewed, on the board they reviewed it on. */
  function confirmAttack() {
    const s = store.getState();
    const preview = s.attackPreview;
    if (!preview || s.supplyGroup || s.settingsOpen || !canUseBoard(s)) return;
    if (s.awaitingInput !== 'selectTo') return;

    const { from, to } = preview;
    if (
      previewBoards.get(preview) !== s.gameState ||
      s.selectedFrom !== from ||
      s.selectedTo !== to ||
      preview.attacker !== s.humanPlayerIndex ||
      !isValidAttack(s.gameState, from, to)
    ) {
      resetSelection();
      return;
    }
    // Callers (Roll dice, the board) drop the promise, so failures end here.
    const startId = gameStartId;
    return executeAttack(s.gameState, preview, startId).catch(err =>
      failTurn(err, startId, 'Attack')
    );
  }

  async function executeAttack(before, move, startId) {
    // Spend the preview synchronously, before a second activation can roll.
    store.setState({ awaitingInput: null, attackPreview: null });
    refreshCandidateHighlights();

    let after;
    try {
      after = applyAction(before, { type: ACTION_TYPES.ATTACK, from: move.from, to: move.to });
    } catch (err) {
      console.warn('[GameController] Human attack failed, resetting selection:', err.message);
      resetSelection();
      return;
    }

    await showBattle(before, after, move, false);
    if (!revealBattle(before, after, startId, false)) return;
    if (after.phase === GAME_PHASES.GAME_OVER) await triggerGameOver(after);
  }

  // Commit immediately. The HUD and dice need the owners from BEFORE the roll,
  // since a successful attack already changed the target's owner in `after`.
  function showBattle(before, after, { from, to }, ai) {
    const { result } = after.history.at(-1);
    const attacker = before.areas[from].owner;
    const defender = before.areas[to].owner;
    store.setState({
      gameState: after,
      matchJournal: stepJournal(before, after),
      battleResult: { ...result, attacker, defender, before },
      animationPhase: 'battle',
      selectedFrom: from,
      selectedTo: to,
    });

    if (ai) {
      renderer?.hexGrid?.setHighlight('from', from);
      renderer?.hexGrid?.setHighlight('to', to);
    }
    const { preferences, aiSpeed } = store.getState();
    const speed = (preferences?.animationSpeed || 1) * (ai ? aiSpeed || 1 : 1);
    if (!renderer?.battle) return delay((ai ? 300 : 400) / speed);
    return renderer.battle.play(result, attacker, defender, {
      speed,
      reducedMotion: isReducedMotion(),
    });
  }

  // Stay synchronous after the roll: the clear and next AI action are one UI render.
  function revealBattle(before, after, startId, ai) {
    if (!stillPlaying(after, startId)) {
      // A replacement match owns its own selection.
      if (ai && !store.getState().gameState) renderer?.hexGrid?.clearSelectionHighlights();
      return false;
    }

    const { battleResult, selectedFrom, selectedTo } = store.getState();
    renderer?.update(before, after);
    soundManager?.play(battleResult.success ? 'success' : 'fail');
    if (renderer && !isReducedMotion()) {
      playBattleEffects(before, battleResult, selectedFrom, selectedTo);
    }

    store.setState({
      ...EMPTY_SELECTION,
      battleResult: null,
      animationPhase: 'idle',
      awaitingInput: ai || after.phase === GAME_PHASES.GAME_OVER ? null : 'selectFrom',
    });
    renderer?.hexGrid?.clearSelectionHighlights();
    if (!ai) refreshCandidateHighlights();
    return true;
  }

  // Optional effects fail independently of one another and the turn.
  function playBattleEffects(before, result, from, to) {
    if (result.success) {
      try {
        renderer.playParticleEffect(to, result.attacker);
      } catch (err) {
        console.error('[GameController] Particle effect failed:', err);
      }
    }
    try {
      if (before.areas[from].dice + before.areas[to].dice >= 10) renderer.screenShake(3, 200);
    } catch (err) {
      console.error('[GameController] Screen shake failed:', err);
    }
  }

  /** Check if reduced motion is active. */
  function isReducedMotion() {
    if (preferencesManager) return preferencesManager.effectiveReducedMotion();
    const motion = store.getState().preferences?.reducedMotion;
    if (motion === 'on' || motion === 'off') return motion === 'on';
    try {
      return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch {
      // matchMedia unavailable in SSR, test environments, or older browsers
      return false;
    }
  }

  // Score this attempt, even if storage is unavailable or holds another tab's result.
  function recordDailyAttempt(challenge, journal, humanIdx, state, drawReason) {
    // `won` from the journal, with the terminal state as the fallback: a
    // journal that failed to close still has to be scored honestly.
    const won = journal?.won ?? state.winner === humanIdx;
    const outcome = {
      won,
      // A win is never a draw; nor is a loss the player already took by
      // elimination, whatever the game did after they stopped playing.
      drew: !won && !!drawReason,
      turns: journal?.turns ?? 0,
      attacks: journal?.attacks ?? 0,
      captures: journal?.captures ?? 0,
    };

    // The storage helpers report browser failures as available: false.
    let official = !challenge.practice;
    let saved = official
      ? saveDailyOfficial(challenge.id, outcome)
      : recordDailyPractice(challenge.id);

    if (official && saved.available && !saved.wrote) {
      // Another tab got there first. Count this run for what it turned out to
      // be, and leave the standing result alone.
      official = false;
      saved = recordDailyPractice(challenge.id);
    }

    const { available, record, streak } = saved;
    return { available, official, record, streak, outcome };
  }

  /** Submit the replay for server verification. Let the UI display any rejection. */
  async function submitDailyScore(name) {
    const normalized = normalizeName(name);
    if (!normalized) throw leaderboardError('name_rejected');

    const { dailyChallenge, dailyResult, currentReplay } = store.getState();
    if (!dailyChallenge || !dailyResult?.official || !currentReplay) {
      throw leaderboardError('not_submittable');
    }

    const outcome = await submitDailyResult({
      date: dailyChallenge.date,
      name: normalized,
      replay: currentReplay,
    });

    const { record } = saveDailySubmission(dailyChallenge.id, {
      name: normalized,
      rank: outcome.rank,
    });
    // A network response can arrive after a new game started.
    if (store.getState().dailyResult === dailyResult && record) {
      store.setState({ dailyResult: { ...dailyResult, record } });
    }
    return outcome;
  }

  /** Freeze the human result at elimination, conquest or a turn-limit draw. */
  async function triggerGameOver(state, drawReason = null) {
    const startId = gameStartId;
    const humanIdx = store.getState().humanPlayerIndex;
    const humanEliminated =
      humanIdx !== null &&
      state.players[humanIdx]?.eliminated === true &&
      state.phase !== GAME_PHASES.GAME_OVER;

    // An elimination replay ends at the attack that removed the human. Spectating
    // to completion later replaces the replay but leaves the scored result frozen.
    const replay = buildGameReplay(state);

    if (renderer && state.winner !== null && !isReducedMotion()) {
      try {
        await renderer.playCelebration();
      } catch (err) {
        console.error('[GameController] Celebration animation failed:', err);
      }
    }
    // A quit or restart during the celebration must never publish the abandoned result.
    if (!stillPlaying(state, startId)) return;

    let { matchJournal, dailyChallenge, dailyResult } = store.getState();
    // A failed journal close can leave it open. Never score twice after spectating.
    const shouldScore = dailyChallenge && matchJournal && !matchJournal.finished && !dailyResult;
    matchJournal = closeJournal(matchJournal, state);
    if (shouldScore) {
      dailyResult = recordDailyAttempt(dailyChallenge, matchJournal, humanIdx, state, drawReason);
      if (!dailyChallenge.practice && !dailyResult.official) {
        dailyChallenge = { ...dailyChallenge, practice: true };
      }
    }

    store.setState({
      gameState: state,
      screen: 'gameOver',
      ...EMPTY_SELECTION,
      awaitingInput: null,
      matchJournal,
      dailyChallenge,
      dailyResult,
      noValidMoves: false,
      reinforcingPlayer: null,
      currentReplay: replay,
      humanEliminated,
      gameOverReason: drawReason,
      quitConfirmOpen: false,
      // Unmounting a focused territory doesn't reliably fire focusout.
      focusedAreaId: null,
    });
    renderer?.hexGrid?.clearFocusHighlight();
    soundManager?.play('over');
  }

  /** Navigate to replay viewer for the current game's replay. */
  function viewGameReplay() {
    const { currentReplay } = store.getState();
    if (currentReplay) {
      replayRenderedState = null;
      openMenu('replay', { replayOrigin: 'gameOver' });
    }
  }

  function restoreLiveBoard(gameState) {
    if (!liveBoardNeedsRedraw || !gameState) return true;
    try {
      renderer.drawMap(gameState);
      liveBoardNeedsRedraw = false;
      return true;
    } catch (err) {
      console.error('[GameController] Failed to restore the live board:', err);
      return false;
    }
  }

  /** Return from replay viewer to the screen that opened it. */
  function goBackFromReplay() {
    const { replayOrigin, gameState } = store.getState();
    replayRenderedState = null;
    if (replayOrigin === 'gameOver') {
      // Always leave History, even if the canvas could not be restored.
      const restored = restoreLiveBoard(gameState);
      store.setState({
        screen: 'gameOver',
        replayOrigin: null,
        error: restored ? null : 'Couldn’t redraw the board. Reopen History to try again.',
      });
    } else if (replayOrigin) {
      store.setState({ screen: replayOrigin, currentReplay: null, replayOrigin: null });
    } else {
      goToTitle();
    }
  }

  /** Resume the surviving bots after human elimination. */
  async function startSpectate() {
    const { gameState } = store.getState();
    if (!gameState || gameState.phase === GAME_PHASES.GAME_OVER) return;
    // Spectate only updates changed territories, so never start it on a
    // partial replay frame. A transient failure on Back gets a second try.
    if (!restoreLiveBoard(gameState)) {
      store.setState({ error: 'Couldn’t redraw the board. Try Spectate again.' });
      return;
    }
    // nextTurn skips eliminated seats, so the human slot never needs a bot.
    // Leave its label intact in the replay.
    gameStartId++;
    store.setState({
      screen: 'playing',
      humanPlayerIndex: null,
      humanEliminated: false,
      ...EMPTY_SELECTION,
      awaitingInput: null,
      reinforcingPlayer: null,
      error: null,
      focusedAreaId: null,
    });
    renderer?.hexGrid?.clearSelectionHighlights();
    renderer?.hexGrid?.clearFocusHighlight();
    startTurn();
  }

  /** Diff consecutive frames of the same replay to avoid rebuilding every territory. */
  function updateReplayBoard(state) {
    if (renderer && state) {
      try {
        if (store.getState().replayOrigin === 'gameOver') liveBoardNeedsRedraw = true;
        const prev = replayRenderedState;
        if (prev && prev.grid === state.grid) {
          renderer.update(prev, state);
        } else {
          renderer.drawMap(state);
        }
        replayRenderedState = state;
      } catch (err) {
        // A failed update() may leave the canvas mid-repaint; drop the cached
        // state so the next step takes the full-drawMap branch and recovers to
        // a consistent board instead of diffing against a stale reference.
        replayRenderedState = null;
        console.error('[GameController] Failed to render replay board:', err);
        throw new Error('Failed to render the game board for this replay step.', { cause: err });
      }
    }
  }

  /** End the human player's turn (called from the UI END TURN button). */
  function endHumanTurn() {
    const storeState = store.getState();
    if (storeState.awaitingInput === null) return;
    const startId = gameStartId;
    // Not returned: a caller that wraps this in a synchronous act() must not be handed a promise.
    endTurn().catch(err => failTurn(err, startId, 'End turn'));
  }

  /** Apply END_TURN action and advance to next player. */
  async function endTurn() {
    const startId = gameStartId;
    const { gameState: prevState, selectedFrom } = store.getState();
    if (!prevState) return;

    let nextState;
    try {
      nextState = applyAction(prevState, { type: ACTION_TYPES.END_TURN });
    } catch (err) {
      // Stop the match as thoroughly as a quit does (#181), with a message.
      failTurn(err, startId, 'End turn action');
      return;
    }

    // The HUD names the ending seat as reinforcing until the next turn opens.
    // Publish that seat in the same write as the engine's already advanced turn.
    store.setState({
      gameState: nextState,
      matchJournal: stepJournal(prevState, nextState),
      ...EMPTY_SELECTION,
      awaitingInput: null,
      animationPhase: 'idle',
      reinforcingPlayer: prevState.turnOrder[prevState.currentPlayerIndex],
    });
    if (selectedFrom != null) renderer?.hexGrid?.clearSelectionHighlights();
    refreshCandidateHighlights(); // the turn is over — nothing left to offer

    renderer?.update(prevState, nextState);
    if (renderer && !isReducedMotion()) {
      // applyAction is immutable. Compare boards directly, without a separate snapshot.
      const changes = [];
      for (let areaId = 1; areaId < nextState.areas.length; areaId++) {
        const oldDice = prevState.areas[areaId].dice;
        const newDice = nextState.areas[areaId].dice;
        if (oldDice !== newDice) changes.push({ areaId, oldDice, newDice });
      }
      if (changes.length) {
        try {
          await renderer.animateReinforcements(changes);
        } catch (err) {
          console.error('[GameController] Reinforcement animation failed:', err);
        }
      }
    }

    // Leaving during the flash cancels the old match's next turn or result.
    if (!stillPlaying(nextState, startId)) return;

    if (nextState.phase === GAME_PHASES.GAME_OVER) return triggerGameOver(nextState);
    if (nextState.turnsTaken >= MAX_GAME_TURNS) return triggerGameOver(nextState, 'turnLimit');

    // Small delay before next turn (cancelled by goToTitle if the player quits)
    clearNextTurnTimer();
    nextTurnTimer = setTimeout(() => {
      nextTurnTimer = null;
      if (startId !== gameStartId) return;
      store.setState({ reinforcingPlayer: null });
      startTurn();
    }, 100);
  }

  return {
    startNewGame,
    startDailyGame,
    retryGame,
    submitDailyScore,
    acceptMap,
    rejectMap,
    goToTitle,
    openQuitConfirm,
    closeQuitConfirm,
    openRules,
    closeRules,
    goToArena: () => openMenu('arena'),
    goToTournament: () => openMenu('tournament'),
    goToOnlineLeaderboard: () => openMenu('onlineLeaderboard'),
    goToReplay,
    handleTerritoryClick,
    confirmAttack,
    toggleLargestGroup,
    cancelSelection,
    endHumanTurn,
    refreshCandidateHighlights,
    viewGameReplay,
    goBackFromReplay,
    startSpectate,
    updateReplayBoard,
  };
}

/** Promise-based delay. */
function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}
