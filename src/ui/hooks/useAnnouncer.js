import { useState, useEffect, useRef } from 'preact/hooks';
import { formatWinChance } from '../../game/attackPreview.js';
import { useGameStore } from './useGameStore.js';
import { spokenName, diceCount } from '../spokenName.js';

/** Speak the same rounded odds and turn-end income as the preview panel. */
function describePreview(preview, rollOnReselect) {
  const { from, to, attackerDice, defenderDice, probability } = preview;
  const { currentReinforcements: now, projectedReinforcements: after } = preview;
  // Readers can omit the punctuation in <1% or >99%.
  const chance = formatWinChance(probability).replace('<', 'less than ').replace('>', 'over ');
  const reward =
    now === after ? `stay at ${diceCount(now)}` : `rise from ${now} to ${diceCount(after)}`;
  const action = rollOnReselect
    ? 'Select this target again to attack, or press Tab to reach Roll dice.'
    : 'Choose another target or press Tab to reach Roll dice.';
  return (
    `Preview. Territory ${from} with ${diceCount(attackerDice)} against territory ${to} with ${diceCount(defenderDice)}. ` +
    `Your chance to win is ${chance}. On a win, reinforcements ${reward}. ${action}`
  );
}

const NO_ATTACKS = 'No attacks available. Press E to end your turn and reinforce.';

/** Territory focus is spoken by BoardFocus. Only turns and rolls belong here. */
export function useAnnouncer(store) {
  const [announcement, setAnnouncement] = useState('');
  const pendingRoll = useRef(null);
  const [screen, awaitingInput, battleResult, rolling] = useGameStore(store, s => [
    s.screen,
    s.awaitingInput,
    s.battleResult,
    s.animationPhase === 'battle',
  ]);
  const [gameState, humanPlayerIndex, playerNames] = useGameStore(store, s => [
    s.gameState,
    s.humanPlayerIndex,
    s.playerNames,
  ]);
  const [selectedFrom, selectedTo] = useGameStore(store, s => [s.selectedFrom, s.selectedTo]);
  const [attackPreview, rollOnReselect, supplyGroup] = useGameStore(store, s => [
    s.attackPreview,
    Boolean(s.attackPreview) && s.preferences?.rollOnReselect !== 'off',
    s.supplyGroup,
  ]);
  const [humanEliminated, gameOverReason, noValidMoves] = useGameStore(store, s => [
    s.humanEliminated,
    s.gameOverReason,
    s.noValidMoves,
  ]);

  const onGameScreen = screen === 'playing' || screen === 'gameOver';
  // A bot sets and clears selectedFrom as it rolls. Letting that trigger the turn
  // prompt would overwrite its battle result with “is thinking”.
  const promptSource = awaitingInput === 'selectTo' ? selectedFrom : null;

  function turnPrompt() {
    // Clear on leaving, so a second game can announce identical words.
    if (!onGameScreen || !gameState) return '';
    if (screen === 'gameOver') {
      const { winner } = gameState;
      if (winner !== null) {
        return winner === humanPlayerIndex
          ? 'Game over. You win!'
          : `Game over. ${spokenName(playerNames, winner)} wins!`;
      }
      if (humanEliminated) return 'Game over. You were eliminated.';
      if (gameOverReason === 'turnLimit') return 'Game over. Draw: turn limit reached.';
      return 'Game over.';
    }
    if (humanPlayerIndex === null) return '';
    const current = gameState.turnOrder[gameState.currentPlayerIndex];
    if (current !== humanPlayerIndex) return `${spokenName(playerNames, current)} is thinking.`;
    if (!awaitingInput) return null; // Keep the last roll until the board accepts input.

    if (supplyGroup) {
      const count = supplyGroup.ids.length;
      const lands = count === 1 ? '1 territory' : `${count} territories`;
      return `Largest connected group. ${lands} would earn ${diceCount(count)} at turn end. Press Escape to return to play.`;
    }
    if (awaitingInput === 'selectFrom') {
      const count = gameState.players[humanPlayerIndex]?.territoryCount || 0;
      const prompt = noValidMoves ? NO_ATTACKS : 'Select a territory to attack from.';
      return `Your turn. You have ${count} territories. ${prompt}`;
    }
    if (attackPreview) return describePreview(attackPreview, rollOnReselect);
    const source = gameState.areas?.[promptSource];
    const prefix = source ? `Territory ${promptSource} selected, ${diceCount(source.dice)}. ` : '';
    return `${prefix}Select a neighboring enemy to preview an attack. Use the arrow keys or Tab to move.`;
  }

  useEffect(() => {
    const prompt = turnPrompt();
    if (prompt !== null) setAnnouncement(prompt);
  }, [
    screen,
    awaitingInput,
    gameState?.currentPlayerIndex,
    humanPlayerIndex,
    playerNames,
    gameState?.winner,
    gameState?.phase,
    promptSource,
    attackPreview,
    rollOnReselect,
    supplyGroup,
    humanEliminated,
    gameOverReason,
    noValidMoves,
  ]);

  // Compose the result while both selected IDs and the post-attack board are
  // available. Read it on settlement, after BoardFocus shows the new owners.
  // Only a later board of the same match reads it, so abandoned rolls stay silent.
  useEffect(() => {
    const pending = pendingRoll.current;
    pendingRoll.current = null;
    const settled =
      pending && onGameScreen && sameMatch(pending.board, gameState) ? pending.line : null;
    // Two bot rolls can end on the same words. A string already in the region
    // is not spoken again, so a repeat gets a trailing no-break space.
    const fresh = line => (line === announcement ? `${line}\u00A0` : line);

    if (!battleResult) {
      if (!settled) return;
      // A settle and a turn change can land in the same render. Append the
      // prompt queued by the first effect only when it introduces a new turn.
      if (
        screen === 'gameOver' ||
        pending.board.currentPlayerIndex !== gameState.currentPlayerIndex
      ) {
        setAnnouncement(queued =>
          fresh(queued && queued !== announcement ? `${settled} ${queued}` : settled)
        );
        return;
      }
      const prompt =
        awaitingInput !== 'selectFrom'
          ? ''
          : noValidMoves
            ? ` ${NO_ATTACKS}`
            : ' Choose another stack or press E to end your turn.';
      setAnnouncement(fresh(settled + prompt));
      return;
    }
    if (!onGameScreen) return;
    const line = describeBattle(
      battleResult,
      gameState,
      selectedFrom,
      selectedTo,
      humanPlayerIndex,
      playerNames
    );
    if (rolling) {
      pendingRoll.current = { board: gameState, line };
      // The AI loop clears a roll and writes its next one with no await
      // between, so both land here. Speak the roll that just settled.
      setAnnouncement(settled ? fresh(settled) : 'Rolling dice.');
    } else {
      setAnnouncement(line);
    }
    // A screen change by itself must never replay an old battle.
  }, [battleResult]);

  return announcement;
}

// Immutable history shares entries by identity, even when retries share a seed.
// Without history, only the original board can settle the roll.
function sameMatch(earlier, later) {
  if (earlier === later) return true;
  const seen = earlier?.history?.length ?? 0;
  return seen > 0 && later?.history?.[seen - 1] === earlier.history[seen - 1];
}

function describeBattle(
  battleResult,
  gameState,
  selectedFrom,
  selectedTo,
  humanPlayerIndex,
  playerNames
) {
  const atkTotal = battleResult.attackerRoll?.total ?? 0;
  const defTotal = battleResult.defenderRoll?.total ?? 0;
  const outcome = battleResult.success ? 'Success' : 'Failed';
  const rolls = `rolled ${atkTotal} vs ${defTotal}. ${outcome}.`;
  const bare = `Attack: ${rolls}`;

  // The defending seat is no longer on the land after a capture.
  // Read the original owners from the result and the counts from the new board.
  const seated = humanPlayerIndex != null;
  const from = selectedFrom != null ? gameState?.areas?.[selectedFrom] : null;
  const to = selectedTo != null ? gameState?.areas?.[selectedTo] : null;

  if (seated && battleResult.attacker === humanPlayerIndex) {
    if (battleResult.success && to)
      return `${bare} Territory ${selectedTo} is yours, ${diceCount(to.dice)}.`;
    if (!battleResult.success && from)
      return `${bare} Territory ${selectedFrom} is down to ${diceCount(from.dice)}.`;
    return bare;
  }

  if (seated && battleResult.defender === humanPlayerIndex && to) {
    const fate = battleResult.success
      ? `Territory ${selectedTo} lost.`
      : `Territory ${selectedTo} holds.`;
    const who = spokenName(playerNames, battleResult.attacker);
    return `${who} attacks your territory ${selectedTo}: ${rolls} ${fate}`;
  }
  return bare;
}
