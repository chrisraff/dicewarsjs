/** Small, immutable human-match summaries. Reads resolved actions; consumes no RNG. */
export function createMatchJournal(state, playerId) {
  const player = state.players[playerId];
  if (!player) return null;
  return {
    playerId,
    turns: 0,
    lastTurn: null,
    attacks: 0,
    captures: 0,
    peakTerritories: player.territoryCount,
    peakIncome: player.largestGroup,
    points: [{ turn: 0, territories: player.territoryCount }],
    finished: false,
  };
}

export function recordMatchStep(journal, before, after) {
  if (!journal || journal.finished) return journal;
  const player = after?.players?.[journal.playerId];
  if (!player) return journal;
  // Only END_TURN increments turnsTaken. Reading the board deltas also works
  // in the verifier, which deliberately runs without replay history.
  const ended = after.turnsTaken !== before.turnsTaken;
  const ownTurn = before.turnOrder[before.currentPlayerIndex] === journal.playerId;
  const attack = ownTurn && !ended;
  const captured =
    attack && player.territoryCount > before.players[journal.playerId].territoryCount;
  const newTurn = ownTurn && journal.lastTurn !== before.turnsTaken;
  return {
    ...journal,
    turns: journal.turns + Number(newTurn),
    lastTurn: ownTurn ? before.turnsTaken : journal.lastTurn,
    attacks: journal.attacks + Number(attack),
    captures: journal.captures + Number(captured),
    peakTerritories: Math.max(journal.peakTerritories, player.territoryCount),
    peakIncome: Math.max(journal.peakIncome, player.largestGroup),
    // The chart counts the human's turns, not every seat's turns.
    points:
      ownTurn && ended
        ? [...journal.points, { turn: after.turnsTaken, territories: player.territoryCount }]
        : journal.points,
  };
}

export function finishMatchJournal(journal, state) {
  if (!journal || journal.finished) return journal;
  // A missing final sample cannot keep a completed match open.
  const player = state?.players?.[journal.playerId];
  return {
    ...journal,
    finished: true,
    won: state?.winner === journal.playerId,
    points: player
      ? [...journal.points, { turn: state.turnsTaken, territories: player.territoryCount }]
      : journal.points,
  };
}
