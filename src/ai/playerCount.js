// Legacy AI tables have at least eight slots. Tournaments can seat more,
// and incomplete views can still contain a higher owner id on the board.
export function playerSlotCount(playerLength, adat, areaMax) {
  let slots = Math.max(8, playerLength || 0);
  for (let i = 1; adat && i < areaMax; i++) {
    const area = adat[i];
    if (area && area.size !== 0 && area.arm >= slots) slots = area.arm + 1;
  }
  return slots;
}

export function getPlayerCount(game) {
  return playerSlotCount(game.player?.length, game.adat, game.AREA_MAX);
}
