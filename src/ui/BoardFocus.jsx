import { visibleBoard } from '../store/GameStore.js';
import { useGameStore } from './hooks/useGameStore.js';
import { spokenName, diceCount } from './spokenName.js';
import { areaElementId } from '../controller/KeyboardController.js';
import { getValidMoves } from '../engine/StateManager.js';

// The clause is part of the accessible name. A toggle or disabled state
// wouldn't explain which territory can attack or why a stack is blocked.
function boardStateClause(id, area, isMine, board) {
  if (!board) return null;
  if (board.inspectedGroup) {
    return board.inspectedGroup.has(id) ? 'in your largest connected group' : null;
  }

  if (board.rolling) {
    if (id === board.selectedFrom) return 'attacking';
    if (id === board.previewTarget) return 'defending';
    return null;
  }

  if (isMine) {
    if (id === board.selectedFrom) return 'selected';
    // Still 'can attack' in target mode: Enter on another source re-picks it.
    if (board.sources.has(id)) return 'can attack';
    // A single die says it already; anything more is the dead end (#204).
    return area.dice > 1 ? 'no enemy neighbor' : null;
  }

  if (board.selectedFrom == null) return null;
  if (id === board.previewTarget) return 'selected target';
  return board.targets.has(id) ? 'valid target' : 'not a valid target';
}

function areaLabel(id, area, humanPlayerIndex, playerNames, board) {
  const dice = diceCount(area.dice);

  if (typeof area.owner !== 'number' || area.owner < 0) {
    return `Territory ${id}, unowned, ${dice}`;
  }

  const isMine = area.owner === humanPlayerIndex;
  const state = boardStateClause(id, area, isMine, board);
  const stateClause = state ? `, ${state}` : '';

  if (isMine) return `Territory ${id}, yours, ${dice}${stateClause}`;

  const spoken = spokenName(playerNames, area.owner);
  const ownerClause = spoken.endsWith(',') ? spoken : `${spoken},`;
  return `Territory ${id}, owned by ${ownerClause} ${dice}${stateClause}`;
}

// Native buttons keep focus through changes of turn and ownership. The
// application role passes arrows and E through screen readers. Its name
// supplies the instructions once, as focus enters the board.
export function BoardFocus({ store, onSelect }) {
  const [gameState, humanPlayerIndex, playerNames] = useGameStore(store, s => [
    visibleBoard(s),
    s.humanPlayerIndex,
    s.playerNames,
  ]);
  const [selectedFrom, rolling, previewTarget, supplyGroup] = useGameStore(store, s => [
    s.selectedFrom,
    s.animationPhase === 'battle',
    s.animationPhase === 'battle' ? s.selectedTo : (s.attackPreview?.to ?? null),
    s.supplyGroup,
  ]);

  if (!gameState || humanPlayerIndex == null) return null;

  const isHumanTurn = gameState.turnOrder[gameState.currentPlayerIndex] === humanPlayerIndex;
  const areas = gameState.areas;

  const suspended = rolling || Boolean(supplyGroup);
  // The AI also writes selectedFrom. Describe only human turns, using the
  // engine's legal moves even if the player turned off visual hints.
  const board = isHumanTurn
    ? {
        selectedFrom,
        previewTarget,
        rolling,
        inspectedGroup: supplyGroup ? new Set(supplyGroup.ids) : null,
        sources: new Set(),
        targets: new Set(),
      }
    : null;
  if (board && !suspended) {
    for (const { from, to } of getValidMoves(gameState)) {
      board.sources.add(from);
      if (from === selectedFrom) board.targets.add(to);
    }
  }

  const buttons = [];
  for (let a = 1; a < areas.length; a++) {
    const area = areas[a];
    if (!area || area.size === 0) continue;
    // A source can have more neighbors than there are arrow directions.
    // Include every legal target in the native tab order, then make the
    // previewed target the last stop before Roll dice.
    const tabStop =
      previewTarget != null && !supplyGroup
        ? a === previewTarget
        : area.owner === humanPlayerIndex || board?.targets.has(a);
    buttons.push(
      <button
        type="button"
        key={a}
        id={areaElementId(a)}
        tabIndex={isHumanTurn && tabStop ? 0 : -1}
        aria-disabled={suspended || undefined}
        onClick={suspended ? undefined : () => onSelect(a)}
      >
        {areaLabel(a, area, humanPlayerIndex, playerNames, board)}
      </button>
    );
  }

  return (
    <div
      role="application"
      onKeyDown={event => {
        // Holding a key through the preview must never confirm an attack.
        if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault();
      }}
      aria-label={
        supplyGroup
          ? 'Game board. Arrow keys explore your largest connected group. Escape returns to play.'
          : 'Game board. Arrow keys move between territories. Enter selects a source or previews a target. Tab to Roll dice to attack. E ends your turn.'
      }
      className="sr-only"
    >
      {buttons}
    </div>
  );
}
