/**
 * Game Controller
 *
 * Orchestrates the game loop. Connects the pure engine, renderer, store,
 * and sound system.  The controller is the only module that calls engine
 * functions and pushes state into the store.
 *
 * @module controller/GameController
 */

import {
  createGame,
  applyAction,
  getValidMoves,
  ACTION_TYPES,
  GAME_PHASES,
} from '../engine/index.js';
import { runAI } from '../engine/AIAdapter.js';
import { AI_STRATEGIES, getAIById, getAIImplementation } from '../ai/aiConfig.js';
import { createReplayFromState } from '../arena/replayFormat.js';
import { getCommunityBotList, loadCommunityBot } from '../arena/communityBots.js';
import { adaptModernBot } from '../arena/modernBotAdapter.js';
import { HUMAN_PLAYER_NAME, playerName } from '../store/GameStore.js';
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

/** Prefix marking a per-slot assignment id as a curated community bot. */
const COMMUNITY_PREFIX = 'community:';

/** The title banner after a match ends because a turn threw (#245). */
const TURN_FAILURE_MESSAGE = 'An error occurred. Returning to title screen.';

const EMPTY_SELECTION = {
  selectedFrom: null,
  selectedTo: null,
  attackPreview: null,
  supplyGroup: null,
};

/**
 * The per-match state that must not survive a route back to the title.
 *
 * Seven routes reach the title screen: goToTitle (the deliberate quit) and six
 * failure exits — the daily recipe bail, startNewGame's luck bail and start
 * catch, rejectMap's two bounces, and failTurn's bounce after a turn throws
 * (#245; it shares goToTitle's reset). Each was already clearing the state it
 * happened to know about; this is the daily half of the same rule, kept in one
 * object so an eighth route (or another field) cannot leave a finished daily's
 * identity, its result card, or a dead-end notice sitting behind the title
 * screen.
 */
const ABANDONED_MATCH_STATE = {
  ...EMPTY_SELECTION,
  awaitingInput: null,
  dailyChallenge: null,
  dailyResult: null,
  matchJournal: null,
  noValidMoves: false,
  reinforcingPlayer: null,
};

/**
 * Hard turn budget for a browser game, counted in completed player-turns
 * (`state.turnsTaken`). The engine only ends a game on total conquest (active ≤ 1) — it
 * has no natural draw — and, unlike the headless drivers, the browser loop
 * (endTurn → startTurn) has no built-in bound. So an AI-vs-AI free-for-all where the
 * leader turtles behind maxed 8-dice borders would hang forever.
 *
 * Set below the headless stalemate cap (matchRunner `DEFAULT_MAX_TURNS` / GameRunner
 * `maxTurns` = 500): a browser game is watched turn-by-turn with animation, so a stalled
 * board should be called a draw well before a headless batch run would bother. 300
 * player-turns (~43 rounds of a 7-player game) still comfortably clears any genuinely
 * decisive game — a game that reaches it is stalled — while ending a hang in a fraction
 * of the wait. 300 sits well below the arena's 500-turn stalemate cap, so any board still
 * unresolved here is stalled by any reasonable measure. (Containment runs this way: every
 * game the arena scores a stalemate at 500 was already unresolved at 300, so arena
 * stalemates ⊆ browser draws — the browser draws the strict superset.) Exported so the
 * boundary tests read the same source of truth.
 */
export const MAX_GAME_TURNS = 300;

/**
 * Resolve a single per-slot assignment id to an engine-callable AI function.
 * Community ids (prefixed `community:`) are compiled and reverse-adapted so the
 * in-game loop can drive them; everything else is a built-in strategy id.
 *
 * @param {string} aiId
 * @returns {Promise<Function>}
 */
async function resolveAIFunction(aiId) {
  if (aiId.startsWith(COMMUNITY_PREFIX)) {
    const communityId = aiId.slice(COMMUNITY_PREFIX.length);
    return adaptModernBot(loadCommunityBot(communityId), aiId);
  }
  return getAIImplementation(aiId);
}

/**
 * Player-facing name for a per-slot assignment id — the same label the title
 * screen's picker shows for that bot, so a seat reads in-game the way it was
 * chosen ("Conqueror is thinking...", not "Player 3"). Community ids resolve
 * through the registry (the `?? id` is defensive only: loadCommunityBot throws
 * first for an id the registry doesn't know, so that seat takes the fallback
 * path in loadAIFunctions and is named for ai_default). Built-in ids resolve
 * like getAIImplementation does (unknown → ai_default), so name and function
 * agree even for a stale id.
 *
 * @param {string} aiId
 * @returns {string}
 */
function displayNameFor(aiId) {
  if (aiId.startsWith(COMMUNITY_PREFIX)) {
    const communityId = aiId.slice(COMMUNITY_PREFIX.length);
    return getCommunityBotList().find(bot => bot.id === communityId)?.name ?? communityId;
  }
  return getAIById(aiId).name;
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
  /**
   * @type {ReturnType<typeof setTimeout> | null} Pending "start the next turn"
   * timer scheduled by endTurn. Held so leaving the game can cancel it: a
   * stray startTurn() firing after goToTitle() has nulled `gameState` would
   * read that as a finished game and throw the player onto the game-over
   * screen (#181).
   */
  let nextTurnTimer = null;
  let gameStartId = 0;
  let lastGameSetup = null;

  /** Cancel a pending next-turn timer, if any. */
  function clearNextTurnTimer() {
    if (nextTurnTimer !== null) {
      clearTimeout(nextTurnTimer);
      nextTurnTimer = null;
    }
  }

  /**
   * Build AI assignment array from config.
   *
   * Returns the per-slot functions, the per-slot display names, and any
   * player-facing notices: when a chosen bot fails to load we fall back to
   * ai_default, but silently swapping it in would misrepresent who the player
   * is up against — so those failures are surfaced (see startNewGame). The
   * names describe what actually loaded, fallback included, so the in-game
   * label never claims a bot that isn't playing.
   *
   * @param {number} playerCount
   * @param {boolean} spectator
   * @param {(string | null)[]} assignmentIds - The selected lineup, including daily overrides.
   * @returns {Promise<{ fns: (Function | null)[], names: string[], warnings: string[] }>}
   */
  async function loadAIFunctions(playerCount, spectator, assignmentIds) {
    const assignments = [...assignmentIds].slice(0, playerCount);

    // In spectator mode, all players are AI (playerCount, not assignments.length:
    // a lineup shorter than the seat count must not leave a seat human-and-idle).
    if (spectator) {
      for (let i = 0; i < playerCount; i++) {
        if (!assignments[i]) assignments[i] = 'ai_default';
      }
    }

    const fns = [];
    const names = [];
    const warnings = [];
    for (let i = 0; i < playerCount; i++) {
      const aiId = assignments[i];
      if (!aiId) {
        fns.push(null); // human
        names.push(HUMAN_PLAYER_NAME);
      } else {
        if (!aiId.startsWith(COMMUNITY_PREFIX) && !AI_STRATEGIES[aiId]) {
          // Not reachable from the title screen (it only emits registry ids), but
          // both resolvers substitute ai_default for an unknown id without a
          // throw — so say so, or a stale/renamed id would seat and label
          // Balanced AI as if it were chosen.
          console.warn(
            `[GameController] Unknown AI id "${aiId}" for player ${i}, substituting ai_default.`
          );
        }
        try {
          // Resolve both before pushing either: a throw between the two pushes
          // would leave fns one longer than names and shift every later seat.
          const fn = await resolveAIFunction(aiId);
          const name = displayNameFor(aiId);
          fns.push(fn);
          names.push(name);
        } catch (err) {
          console.error(
            `Failed to load AI "${aiId}" for player ${i}, falling back to ai_default:`,
            err
          );
          /*
           * Surface the swap either way. A community bot can have a bug, and a
           * built-in is a dynamic import (the personas pull a weights chunk on
           * top) that a network blip or a stale deploy can reject. Seating
           * ai_default silently would misrepresent who the player is up against
           * — all the more now that the seat is labeled by what actually loaded,
           * which would make the downgrade look deliberate. The notice names
           * the fallback the way the seat will (its picker label).
           */
          const fallbackName = getAIById('ai_default').name;
          const chosen = aiId.startsWith(COMMUNITY_PREFIX)
            ? `community bot "${aiId.slice(COMMUNITY_PREFIX.length)}"`
            : `"${AI_STRATEGIES[aiId]?.name ?? aiId}"`;
          warnings.push(
            `Player ${i + 1}: ${chosen} could not load. Using ${fallbackName} instead.`
          );
          try {
            fns.push(await getAIImplementation('ai_default'));
            names.push(fallbackName);
          } catch (fallbackErr) {
            throw new Error(
              `Cannot load any AI for player ${i}: both "${aiId}" and "ai_default" failed`,
              { cause: fallbackErr }
            );
          }
        }
      }
    }
    return { fns, names, warnings };
  }

  /**
   * Fold one resolved transition into the human's campaign journal.
   *
   * Statistics must never break the game loop: the journal is a summary of a
   * game that has already happened in the engine, so a throw in here is logged
   * and the journal left exactly as it was. A missing sample costs a point on a
   * chart; a throw at an attack seam would cost the game.
   *
   * @param {Object} before - Engine state the action was applied to.
   * @param {Object} after - Engine state it produced.
   * @returns {Object | null} The journal to store.
   */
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

  /**
   * Build a Replay object from the current game state.
   * Returns null if the state lacks config (e.g. in unit-test mocks).
   * @param {Object} state - Engine GameState
   * @returns {import('../arena/replayFormat.js').Replay | null}
   */
  function buildGameReplay(state) {
    if (!state || !state.config) return null;
    try {
      const { playerNames } = store.getState();
      const playerCount = state.config.playerCount;
      // The seat's real names (set with the lineup in startNewGame); playerName()
      // supplies the seat-number label for a lineup that was never recorded.
      const bots = Array.from({ length: playerCount }, (_, i) => playerName(playerNames, i));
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
   * Start a game from setup, the daily entry, or a finished match's retry.
   *
   * @param {Object} config
   * @param {number} config.playerCount
   * @param {boolean} config.spectator
   * @param {string} [config.mapSize]
   * @param {(string | null)[]} [config.aiAssignments] - Per-slot AI strategy IDs
   *   (index = player slot, null = human). Falls back to the store's current
   *   assignments when omitted.
   * @param {string} [config.difficulty] - Difficulty mode id ('easy' | 'standard'
   *   | 'hard' | 'custom') the lineup came from. Persisted so the title screen
   *   restores the selection on the next visit (and derives preset lineups from
   *   it); the controller itself only consumes aiAssignments.
   * @param {number} [config.luck] - "Your luck" rung (#179): 0 = Normal, 1 = Lucky,
   *   2 = Very lucky. A Custom-only setting — honoured when `difficulty` is
   *   'custom' and played as Normal under every preset (`resolveLuck`), so the
   *   stored value never carries a handicap behind a preset label. Carried in the
   *   store for the session (not localStorage) like mapSize, and turned into the
   *   engine's `config.handicap` for the human seat; stored as picked even in
   *   spectator mode, where the derived handicap is null (no human seat).
   * @param {Object | null} [challenge] - The daily recipe this match is playing,
   *   with its `practice` flag, or null for an ordinary game.
   * @param {Object} [options]
   * @param {boolean} [options.skipPreview] - Land straight on the playing screen
   *   with the first turn started, instead of offering the map preview. TRY
   *   AGAIN / PRACTICE AGAIN: the player has already seen this exact board — it
   *   is why they pressed the button — so re-offering PLAY/BACK is a click that
   *   asks nothing. Runs acceptMap() itself rather than repeating its two steps,
   *   so both entrances into a live game start the turn the same way.
   */
  async function startNewGame(config, challenge = null, { skipPreview = false } = {}) {
    liveBoardNeedsRedraw = false;
    const startId = ++gameStartId;
    clearNextTurnTimer();
    /*
     * The banner and the load warnings belong to the start that is beginning
     * now, so they go here. The lineup does NOT, and the rule it follows instead
     * is: the names belong to the game they name (#211 item-3 addendum). They
     * are replaced wholesale by the game that replaces it — the success setState
     * below, in the same breath as the new gameState and screen — and emptied on
     * every route back to the title, where no game is named at all: goToTitle,
     * this function's own two title-bound failure exits, startDailyGame's
     * daily-recipe bail, rejectMap's two bounces, and failTurn's bounce after a
     * turn throws. Never ahead of the game.
     *
     * TRY AGAIN now reaches this seam over a finished game. Keep that card's
     * names while its replacement loads, or the winner would briefly become
     * "Player 2" and the live region would announce that changed identity.
     */
    const replacingSelection = store.getState().selectedFrom != null;
    store.setState({ error: null, aiLoadWarnings: [], ...EMPTY_SELECTION, awaitingInput: null });
    if (replacingSelection) renderer?.hexGrid?.clearSelectionHighlights();

    // A failed graphics initialization leaves the title usable. Keep Preview map
    // from transitioning to a blank, unfocusable board in that case.
    if (!renderer || !renderer.initialized) {
      store.setState({ error: 'Cannot start game: graphics engine not available.' });
      return;
    }

    // Preload sounds on first user gesture (autoplay policy)
    if (soundManager && soundManager.loadAll) {
      soundManager.loadAll().catch(err => {
        console.warn('Sound preload failed:', err);
      });
    }

    const playerCount = config.playerCount;
    const spectator = config.spectator;
    /*
     * Map size is a per-game choice from the title screen. Fall back to the
     * store's current value if the caller omits it.
     */
    const mapSize = config.mapSize ?? store.getState().config.mapSize;
    /*
     * Per-slot bot lineup chosen on the title screen. Fall back to the store's
     * current assignments when the caller omits it. Pass the resolved lineup
     * to loadAIFunctions explicitly: daily setup is not written into config.
     */
    const aiAssignments = config.aiAssignments ?? store.getState().config.aiAssignments;

    const difficulty = config.difficulty ?? store.getState().config.difficulty;

    /*
     * "Your luck" rung (#179), resolved against the difficulty: only Custom plays
     * a rung, every preset plays Normal. That keeps the store's fallback honest
     * for a caller that omits `luck` — a stale Custom rung can't be inherited
     * into a preset game. Stored as the player picked it even in spectator mode —
     * the choice belongs to the title screen and must survive an AI-vs-AI
     * detour — but the handicap itself is derived from humanPlayerIndex, which is
     * null when nobody is playing, so a spectator game is unhandicapped.
     */
    const luck = resolveLuck(difficulty, config.luck ?? store.getState().config.luck);
    const humanPlayerIndex = spectator ? null : 0;
    /*
     * luckToHandicap throws on a rung that isn't on the ladder. That has to land
     * on the store's error path like every other start failure. Preview map discards
     * this promise, so an escaping rejection would read as a dead button (and the
     * `error: null` reset above would already have wiped any visible banner).
     * Bailing here also keeps the bad rung out of store.config — the setState
     * that persists it is below. The lineup is emptied for the same reason the
     * catch below empties it: this is a route to the title, and the title names
     * no game. Today it empties nothing — see the note at the top of the
     * function — so it is the rule kept structural, not a stale lineup fixed.
     */
    let handicap;
    try {
      handicap = luckToHandicap(luck, humanPlayerIndex);
    } catch (err) {
      console.error('[GameController] Cannot start game: invalid luck setting', err);
      store.setState({
        screen: 'title',
        gameState: null,
        animationPhase: 'idle',
        awaitingInput: null,
        candidateAreas: null,
        quitConfirmOpen: false,
        rulesOpen: false,
        playerNames: [],
        ...ABANDONED_MATCH_STATE,
        error: "That luck setting isn't available. Pick another and try again.",
      });
      return;
    }

    /*
     * Update store config. Persist mapSize and luck so a later rejectMap()
     * regenerates at the same size, and with the same dice, the player chose.
     */
    store.setState({
      // Daily setup belongs to its board; keep the player's ordinary setup intact.
      ...(!challenge && {
        config: {
          ...store.getState().config,
          playerCount,
          mapSize,
          aiAssignments,
          difficulty,
          luck,
        },
      }),
      humanPlayerIndex,
    });

    /*
     * Whether the board actually came up, so the skipPreview hand-off below runs
     * over a started game only. Deliberately outside the try: acceptMap() drives
     * the first turn, and a throw from there is a mid-game failure, not a failed
     * start — routing it into the catch would bounce a live game to the title
     * under a "Failed to start game" banner.
     */
    let started = false;
    try {
      // Load AI functions
      const { fns, names, warnings } = await loadAIFunctions(playerCount, spectator, aiAssignments);
      if (startId !== gameStartId) return;
      aiFunctions = fns;

      // Create game via engine
      const gameState = createGame({
        playerCount,
        ...resolveMapSize(mapSize),
        handicap,
        ...(config.seed !== undefined && { seed: config.seed }),
      });

      lastGameSetup = {
        playerCount,
        spectator,
        mapSize,
        aiAssignments: [...aiAssignments],
        difficulty,
        luck,
        seed: gameState.config?.seed,
      };

      store.setState({
        gameState,
        screen: 'mapPreview',
        ...EMPTY_SELECTION,
        battleResult: null,
        animationPhase: 'idle',
        awaitingInput: null,
        focusedAreaId: null,
        candidateAreas: null,
        noValidMoves: false,
        reinforcingPlayer: null,
        humanEliminated: false,
        gameOverReason: null,
        /*
         * No path may carry a previous game's open dialog into this one (#181):
         * neither the quit confirm nor the rules card. The rules card is the
         * only overlay that survives a screen change on purpose (see openRules),
         * so a start seam is exactly where it has to be dropped — otherwise a
         * card left up by a throw inside the ErrorBoundary would gate every
         * click and keypress of the new game with no way back.
         */
        quitConfirmOpen: false,
        rulesOpen: false,
        aiLoadWarnings: warnings,
        playerNames: names,
        dailyChallenge: challenge,
        dailyResult: null,
        matchJournal: createMatchJournal(gameState, humanPlayerIndex),
        currentReplay: null,
        replayOrigin: null,
      });
      /*
       * The ring, paired with the `focusedAreaId: null` above — by construction,
       * like every other seam that nulls the id (#211). The only production
       * route that reaches here with a ring up was the end-turn error bounce,
       * now closed at its own seam, but the invariant must not rest on a
       * whole-app reachability argument. drawMap() below retraces every border
       * and rescales, so a ring that survived would be old geometry at a new
       * scale. (`hexGrid` is null until init() succeeds — goToTitle's guard.)
       */
      if (renderer && renderer.hexGrid) renderer.hexGrid.clearFocusHighlight();

      // Draw the map in the renderer
      if (renderer) {
        renderer.drawMap(gameState);
      }
      started = true;
    } catch (err) {
      if (startId !== gameStartId) return;
      console.error('Failed to start new game:', err);
      /*
       * This is a trip back to the title, so it has to leave the same state
       * goToTitle() would (#181) — a confirm dialog raised over the previous
       * game must not still be flagged open on the title screen, and the lineup
       * goes with the game it named (goToTitle empties it too), the setState
       * that would have replaced it wholesale being the one that just threw.
       * The new start id and cleared timer already retired the previous turn.
       */
      store.setState({
        screen: 'title',
        gameState: null,
        animationPhase: 'idle',
        awaitingInput: null,
        candidateAreas: null,
        quitConfirmOpen: false,
        rulesOpen: false,
        playerNames: [],
        ...ABANDONED_MATCH_STATE,
        error: 'Failed to start game. Please try again.',
      });
    }

    /*
     * TRY AGAIN / PRACTICE AGAIN: straight into the game, past the preview.
     * Nothing awaits between the start-id check inside the try and here, so this
     * runs over the board that check cleared — no new race with a later start.
     */
    if (started && skipPreview) acceptMap();
  }

  /**
   * Is this board's ONE scored attempt already on the books?
   *
   * Asked of storage at the moment a match starts, not of the store: a board is
   * practice because a result exists, and only storage knows that (a second tab,
   * an earlier session, or the run that just finished). When storage is
   * unavailable the answer is "no", so the attempt is played as the official one
   * — an unrecordable result is better than silently demoting every game to
   * practice.
   *
   * @param {string} id - Daily id.
   * @returns {boolean}
   */
  function isPracticeBoard(id) {
    try {
      return !!readDailyRecord(id).record?.official;
    } catch (err) {
      console.error('[GameController] Could not read the daily record:', err);
      return false;
    }
  }

  /** Daily games always use the versioned recipe, even after a lucky Custom game. */
  async function startDailyGame(date) {
    let challenge;
    try {
      challenge = createDailyChallenge(date);
    } catch (err) {
      /*
       * A bad date is the only way this throws, and PLAY DAILY discards the
       * promise — so an escaping rejection would read as a dead button. It lands
       * on the store's error path like every other start failure instead, and
       * leaves the title exactly as the other title-bound exits do.
       */
      console.error('[GameController] Cannot start Daily Conquest:', err);
      store.setState({
        screen: 'title',
        gameState: null,
        animationPhase: 'idle',
        awaitingInput: null,
        candidateAreas: null,
        quitConfirmOpen: false,
        rulesOpen: false,
        playerNames: [],
        ...ABANDONED_MATCH_STATE,
        error: "That daily board isn't available. Please try again.",
      });
      return;
    }
    await startNewGame(challenge, { ...challenge, practice: isPracticeBoard(challenge.id) });
  }

  /**
   * Repeat the initial board, dice and turn order; new decisions can change the
   * outcome. Straight into the game — the board is the one just played.
   *
   * A daily retry is PRACTICE whenever the board's scored attempt is on the
   * books, which it will be unless storage refused the write: practice runs are
   * played and counted, but they never replace the official result.
   */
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
    const storeState = store.getState();
    if (storeState.dailyChallenge) {
      /*
       * Everyone plays the same daily board, so there is nothing to re-roll.
       * The UI doesn't offer NEW MAP on a daily preview; say so out loud rather
       * than returning in silence, because a silent no-op here would look like
       * a broken button to whoever put the button back.
       */
      console.warn('[GameController] rejectMap ignored: daily boards cannot be rerolled');
      return;
    }
    const playerCount = storeState.config.playerCount;
    const mapSize = storeState.config.mapSize;
    /*
     * NEW MAP re-rolls the board, not the setup: the handicap has to be rebuilt
     * from the same stored luck rung and human seat, or the player's luck would
     * silently switch off the moment they rejected a map.
     */
    let handicap;
    try {
      handicap = luckToHandicap(
        resolveLuck(storeState.config.difficulty, storeState.config.luck),
        storeState.humanPlayerIndex
      );
    } catch (err) {
      // Same contract as startNewGame: a rung off the ladder is a store error, not a rejection.
      console.error('[GameController] Cannot regenerate map: invalid luck setting', err);
      store.setState({
        screen: 'title',
        gameState: null,
        candidateAreas: null,
        // Unlike startNewGame's exits this one really does have a lineup to
        // empty — NEW MAP is pressed over a named game — but it is the same
        // rule: no route to the title leaves a game named behind it.
        playerNames: [],
        ...ABANDONED_MATCH_STATE,
        error: "That luck setting isn't available. Pick another and try again.",
      });
      return;
    }

    let gameState;
    try {
      gameState = createGame({
        playerCount,
        ...resolveMapSize(mapSize),
        handicap,
      });
    } catch (err) {
      console.error('Failed to regenerate map:', err);
      store.setState({
        screen: 'title',
        gameState: null,
        candidateAreas: null,
        // The other half of the same rule as the luck bail above.
        playerNames: [],
        ...ABANDONED_MATCH_STATE,
        error: 'Map generation failed. Please try again.',
      });
      return;
    }

    if (lastGameSetup) lastGameSetup = { ...lastGameSetup, seed: gameState.config?.seed };
    store.setState({
      gameState,
      ...EMPTY_SELECTION,
      matchJournal: createMatchJournal(gameState, storeState.humanPlayerIndex),
    });
    if (renderer) {
      renderer.drawMap(gameState);
    }
  }

  /**
   * Go back to the title screen, abandoning any game in progress (#181).
   *
   * Invalidate pending AI work, cancel the next turn and roll, and clear
   * highlights before another screen reuses the canvas. An abandoned game
   * leaves no replay or scored result.
   *
   * The title suspends Pixi drawing. Reinforcement and celebration callbacks
   * can still finish on the ticker. Their callers check the screen again
   * after awaiting them.
   */
  function goToTitle() {
    leaveMatch(null);
  }

  /**
   * Stop the match and land on the title with `error` as its banner (null for
   * the deliberate quit). Shared by goToTitle and failTurn, so a bounce after a
   * failed turn leaves exactly what a quit leaves.
   * @param {string | null} error
   */
  function leaveMatch(error) {
    gameStartId++;
    clearNextTurnTimer();
    replayRenderedState = null;
    liveBoardNeedsRedraw = false;
    /*
     * Commit the navigation before touching the renderer: a throw out of a
     * renderer call would otherwise leave the store on 'playing' with the
     * confirm dialog still up (a throw from a UI event handler never reaches
     * the ErrorBoundary).
     */
    store.setState({
      screen: 'title',
      error,
      gameState: null,
      battleResult: null,
      animationPhase: 'idle',
      focusedAreaId: null,
      candidateAreas: null,
      currentReplay: null,
      replayOrigin: null,
      humanEliminated: false,
      gameOverReason: null,
      quitConfirmOpen: false,
      rulesOpen: false,
      playerNames: [],
      ...ABANDONED_MATCH_STATE,
    });
    /*
     * `battle` and `hexGrid` are both null until init() succeeds, and quitting
     * is reachable (via the menu screens) even after the renderer failed to come
     * up — so both are null-checked, unlike the mid-game call sites.
     */
    if (renderer) {
      if (renderer.battle) renderer.battle.cancel();
      if (renderer.hexGrid) renderer.hexGrid.clearHighlights();
    }
  }

  /**
   * Ask to abandon the game in progress: raises the confirm dialog (#181).
   * Only meaningful while playing — the title screen has nothing to abandon.
   */
  function openQuitConfirm() {
    if (store.getState().screen !== 'playing') return;
    store.setState({ quitConfirmOpen: true });
  }

  /** Dismiss the quit confirm, leaving the game exactly as it was. */
  function closeQuitConfirm() {
    store.setState({ quitConfirmOpen: false });
  }

  /*
   * The "How to play" reference. Unlike the quit confirm it is not tied to a
   * screen — every screen offers a way in, and a game running behind the card
   * (an AI turn finishing, even the game ending) leaves it exactly where the
   * player left it, so triggerGameOver deliberately does not touch the flag.
   *
   * The navigation seams that start or abandon a game do clear it, though
   * (startNewGame, goToTitle, the two error bounces): `rulesOpen` gates every
   * click and keypress while it is set, so a card the player can no longer see
   * — one whose render threw inside the ErrorBoundary — would otherwise lock
   * the game with no way out, not even quit-and-restart.
   */
  function openRules() {
    store.setState({ rulesOpen: true });
  }

  /** Dismiss the reference card. */
  function closeRules() {
    store.setState({ rulesOpen: false });
  }

  /*
   * The menu routes below abandon any game in progress by bumping the start id.
   * They also drop `reinforcingPlayer` (#252), because the abandoned endTurn
   * returns without writing once its ownership check fails.
   */
  function goToArena() {
    gameStartId++;
    store.setState({ screen: 'arena', reinforcingPlayer: null });
  }

  function goToTournament() {
    gameStartId++;
    store.setState({ screen: 'tournament', reinforcingPlayer: null });
  }

  function goToOnlineLeaderboard() {
    gameStartId++;
    store.setState({ screen: 'onlineLeaderboard', reinforcingPlayer: null });
  }

  function goToReplay(replay) {
    gameStartId++;
    replayRenderedState = null;
    const { screen } = store.getState();
    const replayOrigin = ATTRACT_SCREENS.includes(screen) ? screen : null;
    store.setState({
      screen: 'replay',
      currentReplay: replay,
      replayOrigin,
      reinforcingPlayer: null,
    });
  }

  /**
   * Start the current player's turn.
   * If AI, runs the AI turn automatically.
   * If human, sets awaitingInput.
   */
  function startTurn() {
    const state = store.getState().gameState;
    if (!state || state.phase === GAME_PHASES.GAME_OVER) {
      store.setState({ screen: 'gameOver', ...EMPTY_SELECTION, awaitingInput: null });
      return;
    }

    const currentPlayerId = state.turnOrder[state.currentPlayerIndex];
    const humanIdx = store.getState().humanPlayerIndex;
    const isHuman = currentPlayerId === humanIdx;

    if (isHuman) {
      store.setState({ awaitingInput: 'selectFrom' });
      refreshCandidateHighlights();
      if (soundManager) soundManager.play('myturn');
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
    const maxMoves = 100;

    for (let i = 0; i < maxMoves; i++) {
      if (startId !== gameStartId) return;
      if (!state || state.phase === GAME_PHASES.GAME_OVER) break;

      // Get one move from the AI
      let move;
      try {
        move = runAI(state, aiFunc);
      } catch (err) {
        console.error(`AI move failed for player ${playerId}:`, err);
        break;
      }

      if (!move) break; // AI ends its turn

      // Validate the move
      const validMoves = getValidMoves(state);
      const isValid = validMoves.some(m => m.from === move.from && m.to === move.to);

      if (!isValid) {
        invalidCount++;
        if (invalidCount >= 3) {
          console.warn(`AI player ${playerId} force-stopped: 3 consecutive invalid moves`);
          break;
        }
        continue;
      }

      // Apply the attack
      const prevState = state;
      try {
        state = applyAction(state, {
          type: ACTION_TYPES.ATTACK,
          from: move.from,
          to: move.to,
        });
      } catch (err) {
        console.error('AI attack action failed:', err);
        break;
      }

      invalidCount = 0;

      // Extract battle result from the latest history entry
      const lastAction = state.history[state.history.length - 1];
      const battleResult = lastAction ? lastAction.result : null;

      /*
       * The two seats, from the board the attack was rolled on — prevState,
       * because a won attack has already flipped the target's owner in the
       * state being published. The live region asks whether the territory an AI
       * just attacked was the human's (#211 item 10), and the dice animation
       * asks for the same pair to color the two hands.
       */
      const atkOwner = prevState.areas[move.from].owner;
      const defOwner = prevState.areas[move.to].owner;

      store.setState({
        gameState: state,
        matchJournal: stepJournal(prevState, state),
        battleResult: battleResult
          ? { ...battleResult, attacker: atkOwner, defender: defOwner, before: prevState }
          : null,
        animationPhase: 'battle',
        selectedFrom: move.from,
        selectedTo: move.to,
      });

      // Mark the two hands while their dice are still on the board.
      renderer?.hexGrid?.setHighlight('from', move.from);
      renderer?.hexGrid?.setHighlight('to', move.to);

      // Play battle animation or brief delay
      const speed = getEffectiveSpeed();
      if (renderer && renderer.battle && battleResult) {
        await renderer.battle.play(battleResult, atkOwner, defOwner, {
          speed,
          reducedMotion: isReducedMotion(),
        });
      } else {
        await delay(300 / speed);
      }

      if (!stillPlaying(state, startId)) {
        // The quit screen can still have this roll's outlines. A replacement
        // match owns its own canvas and input state, so never clear either.
        if (!store.getState().gameState) renderer?.hexGrid?.clearSelectionHighlights();
        return;
      }

      renderer?.update(prevState, state);

      // Sound effects (after animation)
      if (soundManager && battleResult) {
        soundManager.play(battleResult.success ? 'success' : 'fail');
      }

      // Visual effects for AI attacks
      if (renderer && battleResult && !isReducedMotion()) {
        if (battleResult.success) {
          try {
            const atkColor = renderer.getPlayerColor(prevState.areas[move.from].owner);
            renderer.playParticleEffect(move.to, atkColor);
          } catch (err) {
            console.error('[GameController] AI particle effect failed:', err);
          }
        }
        try {
          const atkDice = prevState.areas[move.from]?.dice || 0;
          const defDice = prevState.areas[move.to]?.dice || 0;
          const totalDice = atkDice + defDice;
          if (totalDice >= 10) renderer.screenShake(3, 200);
        } catch (err) {
          console.error('[GameController] AI screen shake failed:', err);
        }
      }

      store.setState({
        battleResult: null,
        animationPhase: 'idle',
        ...EMPTY_SELECTION,
      });

      if (renderer) {
        renderer.hexGrid.clearSelectionHighlights();
      }

      // Check if human has been eliminated (but game continues)
      const humanIdx = store.getState().humanPlayerIndex;
      if (
        humanIdx !== null &&
        state.players[humanIdx]?.eliminated === true &&
        state.phase !== GAME_PHASES.GAME_OVER
      ) {
        return triggerGameOver(state);
      }

      // Check if game is over
      if (state.phase === GAME_PHASES.GAME_OVER) break;
    }

    if (startId !== gameStartId || !state) return;
    if (state.phase === GAME_PHASES.GAME_OVER) return triggerGameOver(state);
    return endTurn();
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

    if (storeState.awaitingInput === 'selectFrom') {
      return [...new Set(moves.map(m => m.from))];
    }
    if (storeState.awaitingInput === 'selectTo' && storeState.selectedFrom != null) {
      return moves.filter(m => m.from === storeState.selectedFrom).map(m => m.to);
    }
    return null;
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
    /*
     * Skip the write when nothing was on offer and nothing is: every AI-turn
     * seam passes through here, and a null-over-null setState still notifies
     * every store subscriber, re-rendering UI that reads none of this.
     */
    if (
      candidates !== null ||
      storeState.candidateAreas !== null ||
      noValidMoves !== storeState.noValidMoves
    ) {
      store.setState({ candidateAreas: candidates, noValidMoves });
    }

    if (!renderer || !renderer.hexGrid) return;
    if (candidates && candidates.length > 0) {
      const kind = store.getState().awaitingInput === 'selectTo' ? 'target' : 'attacker';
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

  /**
   * End a match whose turn threw partway (#245). The roll or turn change is
   * already in the store by the time the renderer runs, so a throw there
   * leaves `animationPhase: 'battle'` or `awaitingInput: null` behind with no
   * way to continue. Bounce to the title with a message instead, the way a quit
   * does.
   *
   * Only the match that started the step may be bounced: a step from an
   * abandoned game can fail after the player has quit or started another one,
   * and a step that already reached the game-over card has nothing left stuck.
   * Those are only logged. Never throws, so callers can hand it a rejection.
   *
   * @param {unknown} err
   * @param {number} startId - `gameStartId` when the failed step began.
   * @param {string} step - Names the step in the console.
   */
  function failTurn(err, startId, step) {
    if (startId !== gameStartId || store.getState().screen !== 'playing') {
      console.error(`[GameController] ${step} failed after its game ended:`, err);
      return;
    }
    console.error(`[GameController] ${step} failed, returning to title:`, err);
    try {
      leaveMatch(TURN_FAILURE_MESSAGE);
    } catch (cleanupErr) {
      // The store is already on the title; only the renderer cleanup threw.
      console.error('[GameController] Clearing the board after a failed turn failed:', cleanupErr);
    }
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
      !getValidMoves(s.gameState).some(move => move.from === from && move.to === to)
    ) {
      resetSelection();
      return;
    }
    // Callers (Roll dice, the board) drop the promise, so failures end here.
    const startId = gameStartId;
    return executeAttack(from, to).catch(err => failTurn(err, startId, 'Attack'));
  }

  /**
   * Execute an attack action.
   * @param {number} fromId
   * @param {number} toId
   */
  async function executeAttack(fromId, toId) {
    const startId = gameStartId;
    // Spend the preview synchronously, before a second activation can roll.
    store.setState({ awaitingInput: null, attackPreview: null });
    refreshCandidateHighlights(); // the offer is spent — take the candidates down

    const prevState = store.getState().gameState;

    let nextState;
    try {
      nextState = applyAction(prevState, {
        type: ACTION_TYPES.ATTACK,
        from: fromId,
        to: toId,
      });
    } catch (err) {
      console.warn('[GameController] Human attack failed, resetting selection:', err.message);
      // The engine refused the move, so the board goes back to offering sources
      // — the same three steps in the same order the player's own cancel runs,
      // shared rather than copied (`resetSelection` above). Not `cancelSelection`:
      // `awaitingInput` is already null here, which its guard rejects.
      resetSelection();
      return;
    }

    const lastAction = nextState.history[nextState.history.length - 1];
    const battleResult = lastAction ? lastAction.result : null;

    /*
     * Both seats, read from the board the attack was ROLLED on. The engine's
     * BattleResult is rolls and an outcome — no seats — and prevState is the
     * only place the DEFENDER's seat still stands: a won attack has already
     * handed the target to the attacker in nextState, which is what the store
     * publishes. The live region needs them to say whose attack this was and
     * whose territory was under it (#211 item 10); the dice animation has
     * always needed them for the two players' colors, and reads the same pair.
     *
     * Unguarded, like the AI loop's pair above: applyAction has just accepted
     * both ids on this very board, and applyAttack throws on an area that is
     * missing or off the board on either side — so a missing one here is a
     * torn state, and these values feed the dice hands' colors as well as the
     * spoken line. Falling back to null would hand the player a mis-coloured
     * roll and a bare battle line instead of a console error.
     */
    const atkOwner = prevState.areas[fromId].owner;
    const defOwner = prevState.areas[toId].owner;

    store.setState({
      gameState: nextState,
      matchJournal: stepJournal(prevState, nextState),
      battleResult: battleResult
        ? { ...battleResult, attacker: atkOwner, defender: defOwner, before: prevState }
        : null,
      animationPhase: 'battle',
      selectedTo: toId,
    });

    // The AI speed control must not accelerate the human's own roll.
    const speed = store.getState().preferences?.animationSpeed || 1;
    if (renderer && renderer.battle && battleResult) {
      await renderer.battle.play(battleResult, atkOwner, defOwner, {
        speed,
        reducedMotion: isReducedMotion(),
      });
    } else {
      await delay(400 / speed);
    }

    /*
     * Quitting mid-animation abandons this attack's aftermath too (#181):
     * goToTitle() has already cleared the board state, so re-arming input (or
     * showing game over) here would fire on the title screen.
     */
    if (!stillPlaying(nextState, startId)) return;
    // The roll was committed immediately. Only reveal the new ownership and
    // dice once both hands have settled, and only on the board they belong to.
    renderer?.update(prevState, nextState);

    if (soundManager && battleResult) {
      soundManager.play(battleResult.success ? 'success' : 'fail');
    }

    // Visual effects (non-blocking)
    if (renderer && battleResult && !isReducedMotion()) {
      if (battleResult.success) {
        try {
          const winColor = renderer.getPlayerColor(prevState.areas[fromId].owner);
          renderer.playParticleEffect(toId, winColor);
        } catch (err) {
          console.error('[GameController] Particle effect failed:', err);
        }
      }
      try {
        const totalDice = (prevState.areas[fromId]?.dice || 0) + (prevState.areas[toId]?.dice || 0);
        if (totalDice >= 10) renderer.screenShake(3, 200);
      } catch (err) {
        console.error('[GameController] Screen shake failed:', err);
      }
    }

    const isOver = nextState.phase === GAME_PHASES.GAME_OVER;
    store.setState({
      battleResult: null,
      animationPhase: 'idle',
      ...EMPTY_SELECTION,
      awaitingInput: isOver ? null : 'selectFrom',
    });

    if (renderer) renderer.hexGrid.clearSelectionHighlights();
    refreshCandidateHighlights(); // re-arm the offer on the post-attack board

    if (isOver) await triggerGameOver(nextState);
  }

  /** Compute effective animation speed (aiSpeed * user preference). */
  function getEffectiveSpeed() {
    const s = store.getState();
    const aiSpeed = s.aiSpeed || 1;
    const prefSpeed = s.preferences?.animationSpeed || 1;
    return aiSpeed * prefSpeed;
  }

  /** Check if reduced motion is active. */
  function isReducedMotion() {
    if (preferencesManager) return preferencesManager.effectiveReducedMotion();
    // Fallback when no preferencesManager is provided (e.g. in tests)
    const prefs = store.getState().preferences;
    if (!prefs) return false;
    if (prefs.reducedMotion === 'on') return true;
    if (prefs.reducedMotion === 'off') return false;
    try {
      return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch {
      // matchMedia unavailable in SSR, test environments, or older browsers
      return false;
    }
  }

  /**
   * Write a completed daily attempt to this browser's records and return what
   * the game-over card should show.
   *
   * The scored/practice split STARTS from the flag the match was begun with —
   * the player was told which kind of run they were playing — but the record
   * store has the final say, because it is the thing that knows whether the
   * board was still unclaimed at the moment the write landed. Two tabs on one
   * board both start official; the second to finish is told `wrote: false`,
   * because `saveDailyOfficial` returned the OTHER tab's standing result, and is
   * demoted to a practice run here. Without that, this tab would show "scored"
   * over a record it did not produce, and offer to post its own replay under it.
   *
   * `outcome` is always THIS attempt's numbers, official or not, so nothing
   * downstream has to reconstruct them from a record that may belong to another
   * run — or from `winner`/`gameOverReason`, which describe the game rather than
   * the player (an eliminated spectator watching a turn-cap draw did not draw).
   *
   * Nothing in here may stop the game reaching its game-over screen — the
   * record store already turns a storage failure into `available: false`, and
   * this catch covers everything else, down to a `localStorage` getter that
   * throws.
   *
   * @param {Object} challenge - store.dailyChallenge (carries `id` and `practice`).
   * @param {Object | null} journal - The closed match journal.
   * @param {number | null} humanIdx
   * @param {Object} state - Terminal engine state.
   * @param {string | null} drawReason - Why the game was called a draw, if it was.
   * @returns {{ available: boolean, official: boolean, record: Object|null, streak: number,
   *   outcome: { won: boolean, drew: boolean, turns: number, attacks: number, captures: number }}}
   */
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

    let official = !challenge.practice;
    try {
      let saved = official
        ? saveDailyOfficial(challenge.id, outcome)
        : recordDailyPractice(challenge.id);

      if (official && saved.available && !saved.wrote) {
        // Another tab got there first. Count this run for what it turned out to
        // be, and leave the standing result alone.
        official = false;
        saved = recordDailyPractice(challenge.id);
      }

      return {
        available: saved.available,
        official,
        record: saved.record,
        streak: saved.streak,
        outcome,
      };
    } catch (err) {
      console.error('[GameController] Could not record the daily attempt:', err);
      return { available: false, official, record: null, streak: 0, outcome };
    }
  }

  /**
   * Post this browser's scored daily result to the shared leaderboard.
   *
   * The replay goes up, not a score: the server re-simulates it against the
   * day's seed and derives the numbers itself, so nothing here is trusted. Only
   * an OFFICIAL result may be submitted — a practice run has no standing —
   * and the rank that comes back is stored beside the record so a later visit
   * shows it instead of offering the post again.
   *
   * Rejections are rethrown with `.code` and a player-readable `.message` for
   * the UI to show; this is a user-initiated action with a visible outcome, so
   * swallowing a failure would leave a button that silently does nothing.
   *
   * @param {string} name - Player-entered display name.
   * @returns {Promise<Object>} The server's SubmissionResult.
   */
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
    /*
     * Re-read rather than closing over the dailyResult above: the submission is
     * a network round trip, and the player may have started another game while
     * it was in flight. Publish only if the result on screen is still this one.
     */
    const current = store.getState().dailyResult;
    if (current && current === dailyResult) {
      store.setState({ dailyResult: { ...current, record: record ?? current.record } });
    }
    return outcome;
  }

  /**
   * Handle game-over transition: determine if the human was eliminated
   * (vs. the game actually ending), build a replay for completed games,
   * optionally play a celebration, then show the gameOver screen.
   */
  async function triggerGameOver(state, { drawReason = null } = {}) {
    const startId = gameStartId;
    const humanIdx = store.getState().humanPlayerIndex;
    const humanEliminated =
      humanIdx !== null &&
      state.players[humanIdx]?.eliminated === true &&
      state.phase !== GAME_PHASES.GAME_OVER;

    /*
     * Build a replay for any game the player can meaningfully review: a completed game
     * (someone conquered the board), a turn-cap draw (finished, if inconclusive), or the
     * human's own elimination. The elimination replay is the game up to the attack that
     * removed them — the game is still running for the remaining AIs (phase stays
     * 'playing', no drawReason) — and it is what a daily loss posts to the leaderboard:
     * the server re-simulates it and reads the same frozen result the card shows. If
     * the player spectates on, the completed game's replay replaces it below.
     */
    const replay =
      state.phase === GAME_PHASES.GAME_OVER || drawReason || humanEliminated
        ? buildGameReplay(state)
        : null;

    if (renderer && state.winner !== null && !isReducedMotion()) {
      try {
        await renderer.playCelebration(state.winner, state);
      } catch (err) {
        console.error('[GameController] Celebration animation failed:', err);
      }
    }
    // A quit or restart during the celebration must never publish the abandoned result.
    if (!stillPlaying(state, startId)) return;

    const { matchJournal, dailyChallenge, dailyResult } = store.getState();
    const finishedJournal = closeJournal(matchJournal, state);
    /*
     * A daily attempt is recorded exactly once, on the first game-over of the
     * match (`!matchJournal.finished`) — spectating on to the AIs' conclusion,
     * a turn-cap draw watched from the game-over screen, or any later pass
     * through here finds the journal already closed and changes nothing. The
     * `!dailyResult` half is the belt to that brace: closeJournal swallows a
     * throw out of finishMatchJournal and hands back the OPEN journal, so
     * without it a statistics bug could re-record a match on its second pass —
     * demoting the run the player already saw scored. Every daily match starts
     * from `dailyResult: null` (startNewGame's success setState, and
     * ABANDONED_MATCH_STATE on every route out), so it can never block the
     * first recording.
     */
    const result =
      dailyChallenge && matchJournal && !matchJournal.finished && !dailyResult
        ? recordDailyAttempt(dailyChallenge, finishedJournal, humanIdx, state, drawReason)
        : dailyResult;

    /*
     * `practice` was decided at match start, from storage; `official` is decided
     * here, by the write that actually happened. The two-tab demotion is the one
     * case where they disagree — a run that started as the scored attempt and
     * lost the race is recorded as practice — and the game-over card reads both
     * (its header the challenge, its body the result). So reconcile the flag
     * onto the challenge rather than leaving two answers in the store; a new
     * object only when the answer actually changed.
     */
    const practice = result ? !result.official : dailyChallenge?.practice;
    const reconciledChallenge =
      dailyChallenge && dailyChallenge.practice !== practice
        ? { ...dailyChallenge, practice }
        : dailyChallenge;

    store.setState({
      gameState: state,
      screen: 'gameOver',
      ...EMPTY_SELECTION,
      awaitingInput: null,
      matchJournal: finishedJournal,
      dailyChallenge: reconciledChallenge,
      dailyResult: result,
      // The playing screen is going away; a dead-end notice must not outlive it.
      noValidMoves: false,
      // Nor may the end-turn reinforcement that led here (#252).
      reinforcingPlayer: null,
      currentReplay: replay,
      humanEliminated,
      gameOverReason: drawReason,
      /*
       * The playing screen is going away (#181): the dialog doesn't pause play,
       * so an AI can finish the game — or eliminate the human — while it is up.
       * Drop the flag here, or Spectate (which flips back to 'playing' without
       * touching it) would resurrect a stale dialog.
       */
      quitConfirmOpen: false,
      /*
       * The playing screen takes BoardFocus with it, and an element removed
       * while it holds focus fires no focusout in Firefox or jsdom — so the
       * mirror is closed here rather than left to a listener that may never
       * run (#211).
       */
      focusedAreaId: null,
    });
    /*
     * The renderer's half of the same seam — and since #211 item 3 it is the
     * ONLY half, on every route in. The two attack seams (the human's and the
     * AI loop's) run clearSelectionHighlights() on the way here, which
     * deliberately leaves the focus layer alone; the endTurn game-over branch
     * and the turn-cap draw clear nothing at all. So the ring comes off the
     * board behind the game-over card here, paired with the `focusedAreaId:
     * null` above, or not at all.
     *
     * Guarded like the other three unmount seams — startNewGame, startSpectate,
     * failTurn's bounce — rather than on a bare `renderer` (#211 item 6):
     * `hexGrid` is null until init() succeeds, and which seams a board that
     * never came up can still reach is not something these four should each be
     * reasoned about separately.
     */
    if (renderer && renderer.hexGrid) renderer.hexGrid.clearFocusHighlight();
    if (soundManager) soundManager.play('over');
  }

  /** Navigate to replay viewer for the current game's replay. */
  function viewGameReplay() {
    const { currentReplay } = store.getState();
    if (currentReplay) {
      gameStartId++;
      replayRenderedState = null;
      store.setState({ screen: 'replay', replayOrigin: 'gameOver' });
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

  /**
   * Switch to spectate mode after human elimination: assign AI to
   * the human slot and return to the playing screen so the remaining
   * AI players finish the game.
   */
  async function startSpectate() {
    const { gameState } = store.getState();
    if (!gameState || gameState.phase === GAME_PHASES.GAME_OVER) return;
    // Spectate only updates changed territories, so never start it on a
    // partial replay frame. A transient failure on Back gets a second try.
    if (!restoreLiveBoard(gameState)) {
      store.setState({ error: 'Couldn’t redraw the board. Try Spectate again.' });
      return;
    }
    const startId = ++gameStartId;

    /*
     * Ensure every player slot has an AI function. playerNames is left alone on
     * purpose: the human's seat is eliminated (that is how we got here), so the
     * bot filling it never acts and can't win, and the replay's `bots` should
     * record the lineup as it was played — that seat was the human's.
     */
    for (let i = 0; i < aiFunctions.length; i++) {
      if (!aiFunctions[i]) {
        try {
          const fallback = await getAIImplementation('ai_default');
          if (startId !== gameStartId) return;
          aiFunctions[i] = fallback;
        } catch (err) {
          if (startId !== gameStartId) return;
          console.error(`[GameController] Failed to load fallback AI for player ${i}:`, err);
          store.setState({ error: 'Could not start spectate mode: AI failed to load.' });
          return;
        }
      }
    }

    store.setState({
      screen: 'playing',
      humanPlayerIndex: null,
      humanEliminated: false,
      ...EMPTY_SELECTION,
      awaitingInput: null,
      reinforcingPlayer: null,
      error: null,
      // BoardFocus unmounts with the human seat, and that unmount is as silent
      // as the game-over one — so the mirror is closed here too (#211).
      focusedAreaId: null,
    });
    // Paired by construction — store id and ring in the same function — like
    // every other seam that nulls the id, not by what happened to run before
    // this one (#211). Guarded like the refreshCandidateHighlights() below:
    // `hexGrid` is null when init() failed.
    renderer?.hexGrid?.clearSelectionHighlights();
    if (renderer && renderer.hexGrid) renderer.hexGrid.clearFocusHighlight();
    refreshCandidateHighlights(); // nobody to hint to once the seat is an AI's

    startTurn();
  }

  /**
   * Redraw the PixiJS canvas to reflect a given game state (used by the replay viewer).
   *
   * The first call for a replay draws the full map; consecutive steps of the
   * same game (same grid reference) diff against the last drawn state instead,
   * which redraws only the territories that changed owner rather than retracing
   * and rebuilding every territory's Graphics 16×/sec at 8x playback.
   */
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

    // Snapshot dice counts before reinforcement
    const diceBefore = [];
    for (let a = 0; a < prevState.areas.length; a++) {
      diceBefore[a] = prevState.areas[a]?.dice ?? 0;
    }

    let nextState;
    try {
      nextState = applyAction(prevState, { type: ACTION_TYPES.END_TURN });
    } catch (err) {
      // Stop the match as thoroughly as a quit does (#181), with a message.
      failTurn(err, startId, 'End turn action');
      return;
    }

    // Compute reinforcement changes
    const changes = [];
    for (let a = 1; a < nextState.areas.length; a++) {
      const newDice = nextState.areas[a]?.dice ?? 0;
      if (newDice !== diceBefore[a]) {
        changes.push({ areaId: a, oldDice: diceBefore[a], newDice });
      }
    }

    /*
     * The seat whose turn just ended stays named as reinforcing (#252) from
     * this write until the next turn opens: through the dice animation, or the
     * instant update under reduced motion, and the 100 ms gap after it, so the
     * HUD goes straight from "<seat> is reinforcing" to the next turn's line.
     * Published with the new board rather than as a write of its own, so the
     * announcer sees no extra step between the last roll and this one.
     */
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

    // Update renderer, then animate reinforcements on top
    if (renderer && changes.length > 0 && !isReducedMotion()) {
      renderer.update(prevState, nextState);
      try {
        await renderer.animateReinforcements(changes);
      } catch (err) {
        console.error('[GameController] Reinforcement animation failed:', err);
      }
    } else if (renderer) {
      renderer.update(prevState, nextState);
    }

    // Leaving during the flash cancels the old match's next turn or result.
    if (!stillPlaying(nextState, startId)) return;

    if (nextState.phase === GAME_PHASES.GAME_OVER) {
      await triggerGameOver(nextState);
      return;
    }

    /*
     * Turn-cap draw. The engine never ends a game short of total conquest, so a stalled
     * AI-vs-AI board (leaders turtling behind maxed 8-dice borders) would loop forever.
     * On reaching MAX_GAME_TURNS with no winner, end it as a draw.
     */
    if (nextState.turnsTaken >= MAX_GAME_TURNS) {
      await triggerGameOver(nextState, { drawReason: 'turnLimit' });
      return;
    }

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
    goToArena,
    goToTournament,
    goToOnlineLeaderboard,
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
