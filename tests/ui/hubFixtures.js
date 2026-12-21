import { createReplayFromActions } from '../../src/arena/replayFormat.js';

const bots = [
  { name: 'Conqueror', wins: 3, gamesPlayed: 5, elo: 1210 },
  { name: 'Blitz', wins: 2, gamesPlayed: 5, elo: 1190 },
];
const names = bots.map(bot => bot.name);

export const standings = {
  bots,
  flagged: [],
  totalGames: 5,
  failedGames: 0,
  replay: createReplayFromActions([], { seed: 7, playerCount: 2 }, { bots: names, winner: 0 }),
};

export const leaderboard = {
  updatedAt: '2026-07-01T00:00:00Z',
  tournamentCount: 3,
  totalGamesPlayed: 420,
  bots,
  replays: [{ file: 'match-1.json', bots: names, turns: 42, winner: names[0] }],
};

export const json = payload => ({ ok: true, json: async () => payload });
