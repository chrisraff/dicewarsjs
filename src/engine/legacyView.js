import { playerSlotCount } from '../ai/playerCount.js';

// Both game and arena bots expect a mutable, ID-indexed adjacency matrix and
// at least eight player slots. The arena omits water cells and exact area sizes.
export function legacyView(areas, players, jun, ban, random) {
  const adat = new Array(areas.length);
  for (let id = 0; id < areas.length; id++) {
    const area = areas[id];
    const join = new Array(areas.length).fill(0);
    if (area) {
      for (const n of area.neighborAreaIds ?? area.neighbors) join[n] = 1;
    }
    adat[id] = area
      ? { size: area.size ?? 1, arm: area.owner, dice: area.dice, join }
      : { size: 0, arm: -1, dice: 0, join };
  }

  const slots = playerSlotCount(players.length, adat, adat.length);
  const player = new Array(slots);
  for (let i = 0; i < slots; i++) {
    const p = players[i];
    player[i] = {
      area_c: p?.territoryCount ?? p?.territories ?? 0,
      dice_c: p?.diceCount ?? p?.totalDice ?? 0,
      area_tc: p?.largestGroup ?? p?.connectedTerritories ?? 0,
      dice_jun: 0,
      stock: p?.stock ?? p?.reinforcements ?? 0,
    };
  }
  while (jun.length < slots) jun.push(jun.length);
  return {
    AREA_MAX: adat.length,
    adat,
    player,
    jun,
    ban,
    area_from: 0,
    area_to: 0,
    random,
    // Older strategies request a refresh. The snapshot already includes area_tc.
    set_area_tc() {},
    get_pn() {
      return this.jun[this.ban];
    },
  };
}

export function legacyMove(view, result) {
  if (result === 0 || !(view.area_from > 0 && view.area_to > 0)) return null;
  return { from: view.area_from, to: view.area_to };
}
