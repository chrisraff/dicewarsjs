/**
 * Screen Reader Announcer Hook
 *
 * Generates announcement text for ARIA live regions from game state changes:
 * whose turn it is, what the board is waiting for and which territory is armed,
 * what a battle did to the board (and to whom), and how the game ended — with a
 * winner, with the human eliminated, in a turn-cap draw, or, failing all three,
 * at least that it is over.
 *
 * The board's own keyboard focus is NOT announced here. It used to be (#211
 * item 1), because the focus ring was virtual and no DOM element held it; since
 * item 2 each territory is a real button in `BoardFocus`, and the browser
 * announces the focused one itself. A second voice over the same move is worse
 * than none.
 *
 * @module ui/hooks/useAnnouncer
 */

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

/**
 * @param {Object} store - GameStore instance
 * @returns {string} Current announcement text
 */
export function useAnnouncer(store) {
  const [announcement, setAnnouncement] = useState('');
  const pendingRoll = useRef(null);
  const rolling = useGameStore(store, s => s.animationPhase === 'battle');

  const screen = useGameStore(store, s => s.screen);
  const awaitingInput = useGameStore(store, s => s.awaitingInput);
  const battleResult = useGameStore(store, s => s.battleResult);
  const gameState = useGameStore(store, s => s.gameState);
  const humanPlayerIndex = useGameStore(store, s => s.humanPlayerIndex);
  const playerNames = useGameStore(store, s => s.playerNames);
  const selectedFrom = useGameStore(store, s => s.selectedFrom);
  const selectedTo = useGameStore(store, s => s.selectedTo);
  const attackPreview = useGameStore(store, s => s.attackPreview);
  const rollOnReselect = useGameStore(
    store,
    s => Boolean(s.attackPreview) && s.preferences?.rollOnReselect !== 'off'
  );
  const supplyGroup = useGameStore(store, s => s.supplyGroup);
  const humanEliminated = useGameStore(store, s => s.humanEliminated);
  const gameOverReason = useGameStore(store, s => s.gameOverReason);
  const noValidMoves = useGameStore(store, s => s.noValidMoves);

  /*
   * The two screens that have a game to talk about. Everything else — title,
   * map preview, arena, tournament, leaderboard, replay — is silent, and the
   * hook has to say so itself: since #211 item 9 the region is mounted for the
   * whole session rather than by the playing / gameOver branches of App's
   * screen switch, so "am I on a game screen?" stopped being implied by being
   * mounted at all.
   */
  const onGameScreen = screen === 'playing' || screen === 'gameOver';

  /*
   * The source the prompt names — the selection, but only while the board is
   * actually waiting for a target. `awaitingInput === 'selectTo'` is written by
   * the own-territory click path in handleTerritoryClick and nowhere else,
   * so it implies the human's turn and a live offer: the AI loop's selection is
   * outside it (nothing arms input on a bot's turn), and so is the human's own
   * battle animation (executeAttack nulls awaitingInput before it writes the
   * attack). The turn effect below depends on THIS rather than on the raw
   * selection, for the reason spelled out at its deps list.
   */
  const promptSource = awaitingInput === 'selectTo' ? selectedFrom : null;

  useEffect(() => {
    /*
     * Off the game screens, empty the line. Two things ride on this:
     *
     * - Silence where there is no game. The store keeps a whole gameState
     *   through the map preview — a fresh board with `awaitingInput: null` and a
     *   turn order that may open on a bot, which is exactly the "is thinking"
     *   branch's precondition below. It would narrate a board nobody is playing.
     * - Making the next game's lines audible. `setAnnouncement(sameString)` is a
     *   no-op: no re-render, no DOM mutation, nothing for assistive tech to
     *   notice. On one persistent region, two games ending "Game over. You win!"
     *   would announce the first and leave the second silent. Clearing on the
     *   way out makes each game's identical line a change again.
     */
    if (!onGameScreen) {
      setAnnouncement('');
      return;
    }

    // No game to talk about: the same rule as the screens above. Unreachable
    // today — every `gameState: null` write also puts the screen on 'title' —
    // but the hook says so itself rather than leave the last line standing.
    if (!gameState) {
      setAnnouncement('');
      return;
    }

    const currentPlayerId = gameState.turnOrder[gameState.currentPlayerIndex];
    const isHumanTurn = currentPlayerId === humanPlayerIndex;

    if (screen === 'gameOver' && gameState.winner !== null) {
      // The visible screen names the winner too (GameOverScreen), so a bot's
      // seat is announced by its bot name. The human seat's recorded name is
      // "You", which the generic template would render as "You wins!" — hence
      // its own branch.
      setAnnouncement(
        gameState.winner === humanPlayerIndex
          ? 'Game over. You win!'
          : `Game over. ${spokenName(playerNames, gameState.winner)} wins!`
      );
      return;
    }

    /*
     * The two ends that name nobody (#211 item 13). A mid-game elimination
     * leaves `winner` null — the surviving AIs play on, so the engine's phase
     * never reaches GAME_OVER — and a turn-cap draw ends a game nobody
     * conquered. Both reach this screen, and without these the branches below
     * narrate "<bot> is thinking." over a game that is finished. The lines are
     * the game-over screen's own subtitles, spoken.
     *
     * The two are exclusive by construction, so the order of the ifs carries
     * nothing: a mid-game elimination reaches triggerGameOver from the AI
     * loop's own elimination check, which passes no drawReason, and the
     * turn-cap draw is only reached with the human's seat still alive — that
     * same check would have ended the game the moment it was not — or with no
     * human seat at all, which is the spectated draw: startSpectate nulls the
     * seat, and triggerGameOver leaves humanEliminated false without one.
     *
     * The block is total, and the last line is the reason: anything else that
     * ends a game without a winner is at least said to have ended, rather than
     * narrated as a bot thinking. Nothing reaches it today — every live area has
     * an owner, so a game always ends with someone standing — but TurnManager
     * does admit `{ over: true, winner: null }`, and this screen is where that
     * would arrive.
     */
    if (screen === 'gameOver' && gameState.winner === null) {
      if (humanEliminated) {
        setAnnouncement('Game over. You were eliminated.');
        return;
      }
      if (gameOverReason === 'turnLimit') {
        setAnnouncement('Game over. Draw: turn limit reached.');
        return;
      }
      setAnnouncement('Game over.');
      return;
    }

    /*
     * No seat, nothing more to say: a spectated game is watched, not played, and
     * every branch below is about the human's turn or the wait for it. Without
     * this, the last line spoken before SPECTATE — which puts the screen back
     * on 'playing' and nulls only the seat — would sit in the region for the whole
     * spectated game. The old per-screen remount cleared it as a side effect;
     * one node for the session (#211 item 9) means the hook has to say so.
     *
     * Below the game-over branches, not above them: a spectated game still ends
     * out loud, and neither of those lines is about a seat — the winner is named
     * as a bot, and a turn-cap draw is one of the ways a spectated AI-vs-AI game
     * ends.
     */
    if (humanPlayerIndex === null) {
      setAnnouncement('');
      return;
    }

    if (isHumanTurn && awaitingInput && supplyGroup) {
      const count = supplyGroup.ids.length;
      const lands = count === 1 ? '1 territory' : `${count} territories`;
      setAnnouncement(
        `Largest connected group. ${lands} would earn ${diceCount(count)} at turn end. Press Escape to return to play.`
      );
      return;
    }

    if (isHumanTurn && awaitingInput === 'selectFrom') {
      const territories = gameState.players[humanPlayerIndex]?.territoryCount || 0;
      /*
       * A turn with no legal attack is a real board state — every territory of
       * yours is down to one die, or hemmed in by your own land — and telling
       * someone who cannot see the board to "select a territory to attack from"
       * sends them round every one of their own buttons to discover that none
       * of them will do anything. The sighted player is told (GameOverlay's
       * instruction line), so this line owes the same.
       *
       * `store.noValidMoves` is the controller's own derivation, from the
       * engine's `getValidMoves`, maintained wherever it refreshes the board
       * hints and independent of the boardHints preference (#196: one owner, so
       * the prompt, the hints and the territory buttons cannot disagree).
       */
      setAnnouncement(
        noValidMoves
          ? `Your turn. You have ${territories} territories. No attacks available. Press E to end your turn and reinforce.`
          : `Your turn. You have ${territories} territories. Select a territory to attack from.`
      );
      return;
    }

    if (isHumanTurn && awaitingInput === 'selectTo') {
      if (attackPreview) {
        setAnnouncement(describePreview(attackPreview, rollOnReselect));
        return;
      }
      /*
       * The source is named with the id and the count the player just heard on
       * its button — `Territory 5 selected, 4 dice.` against the button's
       * `Territory 5, yours, 4 dice, selected` — so the dice parse as the
       * territory's rather than as something about the attack. A selection this
       * hook cannot resolve to an area leaves the prompt bare rather than
       * half-said.
       *
       * Some sources have more neighbors than there are arrow directions.
       * Tab provides a second path to every legal target.
       */
      const source = promptSource != null ? gameState.areas?.[promptSource] : null;
      const prefix = source
        ? `Territory ${promptSource} selected, ${diceCount(source.dice)}. `
        : '';
      setAnnouncement(
        `${prefix}Select a neighboring enemy to preview an attack. Use the arrow keys or Tab to move.`
      );
      return;
    }

    if (!isHumanTurn && humanPlayerIndex !== null) {
      setAnnouncement(`${spokenName(playerNames, currentPlayerId)} is thinking.`);
      return;
    }
  }, [
    screen,
    awaitingInput,
    gameState?.currentPlayerIndex,
    humanPlayerIndex,
    playerNames,
    gameState?.winner,
    gameState?.phase,
    /*
     * The selection, gated on the prompt being up (`promptSource`, above).
     * Changing your mind about the source moves nothing else — same screen,
     * same phase, same turn, same board — so without it here the prompt would
     * go on naming the territory the player has just moved away from.
     * Re-picking the SAME source recomputes the same string, and
     * setAnnouncement of the string already in state is a no-op, which is the
     * right answer for a selection that did not change.
     *
     * The gate is what keeps the AI's attacks out of this effect. The AI loop
     * writes `selectedFrom` for the battle it is animating and nulls it again
     * when the dice stop, so the raw value would run this effect twice per AI
     * attack — and the second of those runs is the clear, a render where the
     * battle effect has nothing to say and this one would lay "<bot> is
     * thinking." over the line that had just told the player which of their
     * territories the bot took.
     */
    promptSource,
    attackPreview,
    rollOnReselect,
    supplyGroup,
    /*
     * The two winnerless ends read above. Both are written in the same setState
     * as the `screen` that shows them, so neither is a change this effect would
     * otherwise sleep through — they are here because the effect reads them.
     */
    humanEliminated,
    gameOverReason,
    /*
     * The dead-end flag. It is written as the turn is armed, in the same pass
     * that refreshes the hints, so it usually arrives with the `awaitingInput`
     * above — but not always: a bot's capture can leave the human's board with
     * no legal attack mid-turn, and then this is the only dep that moves.
     */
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
      /*
       * The controller clears the roll and, with no await between, ends the
       * turn or shows the game-over screen, so this render can carry the next
       * line too. The turn effect above ran first in this commit: a line it
       * queued is `queued` while `announcement` is still the rendered one.
       * Speak the outcome, then that line. Within one turn, the prompt for
       * the next attack replaces the turn effect's "Your turn" line instead.
       */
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
            ? ' No attacks available. Press E to end your turn and reinforce.'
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

/**
 * Whether `later` is `earlier` or a board its own match went on to reach.
 * Each engine action appends a new history entry and keeps the earlier
 * entries by reference, so a later board of the match holds the very entry
 * `earlier` ended on, at the same index. A new game, a retry on the same seed,
 * or a replay starts from an empty history and builds its own entries. With
 * no entry to compare (history off), only the same board counts.
 */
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
