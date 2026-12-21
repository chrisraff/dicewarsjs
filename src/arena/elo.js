export const DEFAULT_RATING = 1200;
export const DEFAULT_K = 32;

export function expectedScore(ratingA, ratingB) {
  return 1 / (1 + 10 ** ((ratingB - ratingA) / 400));
}

// Players arrive in finishing order. Each higher seat beats each lower
// seat once, sharing the K factor equally across its opponents.
export function updateEloRatings(players, kFactor = DEFAULT_K) {
  const n = players.length;
  if (n < 2) return players.map(({ name, elo }) => ({ name, elo, delta: 0 }));
  for (const { name, elo } of players) {
    if (!Number.isFinite(elo)) throw new Error(`Invalid ELO for player "${name}": ${elo}`);
  }

  const k = kFactor / (n - 1);
  const deltas = new Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const gain = k * (1 - expectedScore(players[i].elo, players[j].elo));
      deltas[i] += gain;
      deltas[j] -= gain;
    }
  }
  return players.map(({ name, elo }, i) => ({
    name,
    elo: Math.round(elo + deltas[i]),
    delta: Math.round(deltas[i]),
  }));
}
