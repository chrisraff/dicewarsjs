import { playerName } from '../store/GameStore.js';

// A seat number disambiguates duplicate bot names when color isn't available.
export function spokenName(playerNames, playerId) {
  const name = playerName(playerNames, playerId);
  const repeated = playerNames?.indexOf(name) !== playerNames?.lastIndexOf(name);
  return repeated ? `${name}, player ${playerId + 1},` : name;
}

export function diceCount(dice) {
  return dice === 1 ? '1 die' : `${dice} dice`;
}
