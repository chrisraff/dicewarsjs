// Emit raw changes since the last learner frame, including the terminal one.
// The trainer weights these signals. A capture lost again in the same interval
// has zero net territory value.
export function createRewardShapingTracker(learnerSeat) {
  const eliminated = new Set();
  let prevTerritories = null;
  let kills = 0;

  return {
    reset(initialState) {
      prevTerritories = null;
      kills = 0;
      eliminated.clear();
      for (const player of initialState?.players ?? []) {
        if (player.eliminated) eliminated.add(player.id);
      }
    },

    recordTurn(state, currentPlayerId) {
      // Track every elimination, but credit only those on the learner's turn.
      for (const { id, eliminated: dead } of state.players) {
        if (!dead || eliminated.has(id)) continue;
        eliminated.add(id);
        if (currentPlayerId === learnerSeat) kills++;
      }
    },

    frameSignals(currentTerritories) {
      const deltaTerritory = prevTerritories === null ? 0 : currentTerritories - prevTerritories;
      const elimsByLearner = kills;
      prevTerritories = currentTerritories;
      kills = 0;
      return { deltaTerritory, elimsByLearner };
    },
  };
}
