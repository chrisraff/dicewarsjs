import { updateEloRatings, DEFAULT_RATING } from './elo.js';
import { reportBotErrors } from './botErrorReport.js';

// Key by bot name because pairings and seat rotations change player indices.
export function createArenaAccumulator(bots, initialRatings = {}) {
  const ratings = Object.create(null);
  const accum = Object.create(null);
  for (const { name } of bots) {
    const initial =
      initialRatings && Object.hasOwn(initialRatings, name) ? initialRatings[name] : null;
    ratings[name] = initial ?? DEFAULT_RATING;
    accum[name] = {
      wins: 0,
      draws: 0,
      gamesPlayed: 0,
      totalPlacement: 0,
      totalTerritories: 0,
      totalAttacks: 0,
      totalAttackWins: 0,
      turns: 0,
      errors: 0,
      invalidMoves: 0,
      maxMovesHit: 0,
    };
  }
  return { ratings, accum };
}

export function accumulateMatch({ accum, ratings }, { botStats, winner, placements }) {
  for (const stat of botStats) {
    const a = accum[stat.name];
    a.gamesPlayed++;
    if (winner === null) a.draws++;
    else if (winner === stat.playerIndex) a.wins++;
    a.totalPlacement += stat.placement;
    a.totalTerritories += stat.finalTerritories;
    a.totalAttacks += stat.attacksMade;
    a.totalAttackWins += stat.attacksWon;
    a.turns += stat.turns;
    a.errors += stat.errors;
    a.invalidMoves += stat.invalidMoves;
    a.maxMovesHit += stat.maxMovesHit;
  }
  const ranked = placements.map(seat => {
    const { name } = botStats[seat];
    return { name, elo: ratings[name] };
  });
  for (const { name, elo } of updateEloRatings(ranked)) ratings[name] = elo;
}

export function flaggedBots({ accum }, bots, options) {
  const totals = bots.map(({ name }) => {
    const { errors, turns, totalAttacks: attacks, invalidMoves, maxMovesHit } = accum[name];
    return { name, errors, turns, attacks, invalidMoves, maxMovesHit };
  });
  return reportBotErrors(totals, options);
}

function average(total, count, digits) {
  return count ? +(total / count).toFixed(digits) : 0;
}

export function finalizeArenaStats(acc, bots, { label, warn } = {}) {
  const rows = bots.map(({ name }) => {
    const a = acc.accum[name];
    return {
      name,
      wins: a.wins,
      gamesPlayed: a.gamesPlayed,
      avgPlacement: average(a.totalPlacement, a.gamesPlayed, 2),
      avgTerritories: average(a.totalTerritories, a.gamesPlayed, 1),
      avgAttacks: average(a.totalAttacks, a.gamesPlayed, 1),
      attackWinRate: average(a.totalAttackWins, a.totalAttacks, 3),
      elo: acc.ratings[name],
      errors: a.errors,
      invalidMoves: a.invalidMoves,
      maxMovesHit: a.maxMovesHit,
    };
  });
  rows.sort((a, b) => b.elo - a.elo);
  return { bots: rows, flagged: flaggedBots(acc, bots, { label, warn }) };
}
