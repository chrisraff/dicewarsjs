import { DIFFICULTY_MODES } from '../ai/difficultyModes.js';
import { DEFAULTS } from './PreferencesManager.js';
import { DEFAULT_LUCK } from '../utils/config.js';

/** @typedef {'title' | 'mapPreview' | 'playing' | 'gameOver' | 'arena' | 'tournament' | 'replay' | 'onlineLeaderboard'} Screen */
/** @typedef {'idle' | 'battle'} AnimationPhase */
/** @typedef {'selectFrom' | 'selectTo' | null} AwaitingInput */

/**
 * @typedef {Object} StoreState
 * @property {import('../engine/types.js').GameState | null} gameState
 * @property {Screen} screen
 * @property {number | null} selectedFrom
 * @property {number | null} selectedTo
 * @property {ReturnType<typeof import('../game/attackPreview.js').getAttackPreview>} attackPreview
 * @property {ReturnType<typeof import('../game/attackPreview.js').getLargestGroup> | null} supplyGroup
 * @property {Object | null} battleResult - Includes the pre-roll board and both original owners.
 * @property {AnimationPhase} animationPhase
 * @property {number | null} reinforcingPlayer - The ending seat while the engine is already on the next turn.
 * @property {AwaitingInput} awaitingInput
 * @property {number | null} humanPlayerIndex
 * @property {number[] | null} candidateAreas - Null hides hints. An empty list means no legal choices.
 * @property {number | null} focusedAreaId - Mirrors DOM focus on a territory button.
 * @property {boolean} humanEliminated
 * @property {'turnLimit' | null} gameOverReason
 * @property {boolean} quitConfirmOpen
 * @property {boolean} rulesOpen
 * @property {boolean} settingsOpen - Owned and cleared by SettingsPanel, including on unmount.
 * @property {number} aiSpeed
 * @property {string | null} error
 * @property {string[]} aiLoadWarnings
 * @property {string[]} playerNames - Actual lineup after bot fallback. Spectating preserves the human label.
 * @property {Object} config - Ordinary setup survives Daily Conquest.
 * @property {typeof DEFAULTS} preferences
 * @property {Object | null} dailyChallenge - Daily recipe plus the practice flag, reconciled when recorded.
 * @property {Object | null} dailyResult - Read outcome for this attempt. The stored record can belong to another tab.
 * @property {Object | null} matchJournal - Human statistics frozen at elimination, even when spectating.
 * @property {boolean} noValidMoves - The human has no attacks left, independent of the hint setting.
 * @property {Object | null} currentReplay
 * @property {Screen | null} replayOrigin
 */

export const EMPTY_SELECTION = Object.freeze({
  selectedFrom: null,
  selectedTo: null,
  attackPreview: null,
  supplyGroup: null,
});

// Drop the previous game's controls and result on every start and return to title.
// Ordinary setup and preferences survive both transitions.
export const ABANDONED_MATCH_STATE = Object.freeze({
  ...EMPTY_SELECTION,
  gameState: null,
  awaitingInput: null,
  animationPhase: 'idle',
  battleResult: null,
  candidateAreas: null,
  focusedAreaId: null,
  noValidMoves: false,
  reinforcingPlayer: null,
  humanEliminated: false,
  gameOverReason: null,
  quitConfirmOpen: false,
  rulesOpen: false,
  currentReplay: null,
  replayOrigin: null,
  dailyChallenge: null,
  dailyResult: null,
  matchJournal: null,
});

/** Keep the board, roster and keyboard labels in sync while the dice roll. */
export function visibleBoard(state) {
  return state.battleResult?.before ?? state.gameState;
}

/** The human seat's entry in `playerNames` (and in a game replay's `bots`). */
export const HUMAN_PLAYER_NAME = 'You';

export function playerName(playerNames, playerId) {
  return playerNames?.[playerId] ?? `Player ${playerId + 1}`;
}

/** @param {Partial<StoreState>} [initialOverrides] */
export function createGameStore(initialOverrides) {
  /** @type {StoreState} */
  let state = {
    ...ABANDONED_MATCH_STATE,
    screen: 'title',
    humanPlayerIndex: 0,
    settingsOpen: false,
    aiSpeed: 1,
    error: null,
    aiLoadWarnings: [],
    playerNames: [],
    preferences: { ...DEFAULTS },
    config: {
      playerCount: 7,
      mapSize: 'medium',
      difficulty: 'standard',
      aiAssignments: [...DIFFICULTY_MODES.standard.lineup],
      luck: DEFAULT_LUCK,
    },
    ...initialOverrides,
  };
  const listeners = new Set();

  function getState() {
    return state;
  }

  /**
   * Shallow-merge partial updates and notify subscribers.
   * @param {Partial<StoreState>} partial
   */
  function setState(partial) {
    const prev = state;
    state = { ...state, ...partial };
    for (const fn of listeners) {
      try {
        fn(state, prev);
      } catch (err) {
        console.error('[GameStore] Subscriber threw:', err);
      }
    }
  }

  /**
   * Subscribe to state changes.
   * @param {(next: StoreState, prev: StoreState) => void} listener
   * @returns {() => void} unsubscribe function
   */
  function subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  return { getState, setState, subscribe };
}
