import { applyAction, isValidAttack } from './StateManager.js';
import { ACTION_TYPES, GAME_PHASES, MAX_MOVES_PER_TURN } from './constants.js';
import { deriveBotRandom } from './rng.js';
import { legacyMove, legacyView } from './legacyView.js';

export function createLegacyGameView({ areas, players, turnOrder, currentPlayerIndex, rngState }) {
  const random = deriveBotRandom(rngState, turnOrder[currentPlayerIndex]);
  return legacyView(areas, players, [...turnOrder], currentPlayerIndex, random);
}

/**
 * Legacy strategies write a move into a throwaway view. Only adaptModernBot
 * wrappers may receive engine state. They sanitize it before calling the bot
 * and catch bot errors, so a throw here indicates an adapter failure.
 */
export function runAI(state, aiFunction) {
  const playerId = state.turnOrder[state.currentPlayerIndex];
  if (aiFunction?.__modernBot) {
    let move;
    try {
      move = aiFunction(state);
    } catch (err) {
      throw new Error(`Modern bot adapter error for player ${playerId}: ${err.message}`, {
        cause: err,
      });
    }
    if (move && typeof move.from === 'number' && typeof move.to === 'number') {
      if (move.from > 0 && move.to > 0) return { from: move.from, to: move.to };
      // Only (0, 0) is a deliberate end-turn sentinel.
      if (!(move.from === 0 && move.to === 0)) {
        console.warn(
          `Modern bot for player ${playerId} returned an out-of-range move ` +
            `(from=${move.from}, to=${move.to}). Treating as end turn.`
        );
      }
    }
    return null;
  }

  const view = createLegacyGameView(state);
  let result;
  try {
    result = aiFunction(view);
  } catch (err) {
    console.error(`AI threw for player ${playerId}: ${err.message}\n${err.stack}`);
    // Re-throw infrastructure errors that indicate adapter bugs, not AI logic errors
    if (err instanceof TypeError || err instanceof ReferenceError || err instanceof RangeError) {
      throw new Error(`AI adapter error for player ${playerId}: ${err.message}`, { cause: err });
    }
    return null;
  }

  const move = legacyMove(view, result);
  if (!move && result !== undefined && result !== 0) {
    console.warn(
      `AI for player ${playerId} returned unexpected value (${result}) without setting area_from/area_to. Treating as end turn.`
    );
  }
  return move;
}

// Headless simulation ends a turn on the first invalid move. Interactive
// and competitive matches instead allow three consecutive mistakes.
export function runFullAITurn(state, aiFunction, options = {}) {
  const maxMoves = options.maxMoves ?? MAX_MOVES_PER_TURN;
  for (let i = 0; i < maxMoves && state.phase !== GAME_PHASES.GAME_OVER; i++) {
    const move = runAI(state, aiFunction);
    if (!move) break;
    const { from, to } = move;
    if (!isValidAttack(state, from, to)) {
      const playerId = state.turnOrder[state.currentPlayerIndex];
      console.warn(
        `AI proposed invalid move from=${from} to=${to} for player ${playerId}. Ending turn.`
      );
      break;
    }
    state = applyAction(state, { type: ACTION_TYPES.ATTACK, from, to });
  }
  return state.phase === GAME_PHASES.GAME_OVER
    ? state
    : applyAction(state, { type: ACTION_TYPES.END_TURN });
}
