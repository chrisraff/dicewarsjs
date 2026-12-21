// Drive the real controller and bots so both server suites verify the recordings
// a browser actually produces. Fake timers collapse the delay between turns.
import { createGameController } from '../../src/controller/GameController.js';
import { createGameStore } from '../../src/store/GameStore.js';
import { getValidMoves } from '../../src/engine/StateManager.js';
import { GAME_PHASES } from '../../src/engine/constants.js';

export const BOARD = '2026-09-16';

// Different attack margins produce two wins and two losses on the same board.
// Break equal advantages by territory id to keep each game reproducible.
function humanMove(state, margin) {
  let best = null;
  for (const move of getValidMoves(state)) {
    const gain = move.attackerDice - move.defenderDice;
    if (gain < margin) continue;
    if (
      !best ||
      gain > margin ||
      move.from < best.from ||
      (move.from === best.from && move.to < best.to)
    ) {
      best = move;
      margin = gain;
    }
  }
  return best;
}

export function throughTurn(replay, cap) {
  let turns = 0;
  for (const [i, action] of replay.actions.entries()) {
    if (action.type === 'END_TURN' && ++turns === cap) {
      return { ...replay, actions: replay.actions.slice(0, i + 1) };
    }
  }
  throw new Error(`Fixture ended before turn ${cap}`);
}

export async function playDailyGame({ date = BOARD, margin = 1, spectateToEnd = false } = {}) {
  const records = new Map();
  vi.stubGlobal('localStorage', {
    getItem: key => records.get(key) ?? null,
    setItem: (key, value) => records.set(key, value),
  });
  vi.useFakeTimers();
  try {
    const store = createGameStore({ preferences: { reducedMotion: 'on', boardHints: 'off' } });
    const controller = createGameController(store, {
      initialized: true,
      drawMap() {},
      update() {},
      battle: { async play() {}, cancel() {} },
    });
    await controller.startDailyGame(date);
    controller.acceptMap();

    let eliminatedAt = null;
    for (let step = 0; step < 4000; step++) {
      const { screen, gameState, awaitingInput, humanEliminated, currentReplay, matchJournal } =
        store.getState();
      if (screen !== 'playing') {
        if (
          spectateToEnd &&
          !eliminatedAt &&
          humanEliminated &&
          gameState.phase !== GAME_PHASES.GAME_OVER
        ) {
          eliminatedAt = { count: gameState.history.length, turns: gameState.turnsTaken };
          await controller.startSpectate();
          continue;
        }
        if (screen !== 'gameOver' || !currentReplay)
          throw new Error(`Incomplete fixture on ${date}`);
        return { replay: currentReplay, journal: matchJournal, eliminatedAt };
      }
      if (awaitingInput === 'selectFrom') {
        const move = humanMove(gameState, margin);
        if (move) {
          controller.handleTerritoryClick(move.from);
          controller.handleTerritoryClick(move.to);
          controller.confirmAttack();
        } else {
          controller.endHumanTurn();
        }
      }
      await vi.advanceTimersByTimeAsync(200);
    }
    throw new Error(`Fixture on ${date} did not finish`);
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
}
