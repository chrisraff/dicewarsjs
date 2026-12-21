import { tournamentReport } from '../../scripts/lib/online-tournament.mjs';
import { DEFAULT_RATING } from '../../src/arena/elo.js';

const bots = ['Broken', 'Healthy', 'Newcomer'].map((name, i) => ({
  name,
  elo: 1400.4 - i * 50,
  wins: 10,
  gamesPlayed: 30,
  avgPlacement: 2.5,
  attackWinRate: 0.55,
  errors: i === 0 ? 25 : 2,
  invalidMoves: 1,
  maxMovesHit: 3,
}));
const broken = { name: 'Broken', errors: 25, invalidMoves: 5, errorFraction: 2 / 3 };
const game = { file: 'replay-1.json', winner: 'Healthy' };

function publish(flagged) {
  return tournamentReport({
    result: { bots, flagged, totalGames: 100, failedGames: 2 },
    previous: { tournamentCount: 4, totalGamesPlayed: 400, ratings: { Healthy: 1280 } },
    authorByName: new Map([['Newcomer', 'alice']]),
    replays: [game],
    updatedAt: '2026-07-08T12:00:00Z',
  });
}

it('excludes the flagged leader from both outputs and keeps the same error record', () => {
  const { leaderboard, entry } = publish([broken]);
  const flagged = [{ ...broken, maxMovesHit: 0, errorFraction: 0.667 }];
  expect(leaderboard).toMatchObject({
    tournamentCount: 5,
    totalGamesPlayed: 500,
    flagged,
    replays: [game],
    bots: [
      {
        name: 'Healthy',
        author: 'built-in',
        elo: 1350,
        previousElo: 1280,
        winRate: 0.333,
        errors: 2,
        invalidMoves: 1,
        maxMovesHit: 3,
      },
      { name: 'Newcomer', author: 'alice', previousElo: DEFAULT_RATING },
    ],
  });
  expect(entry).toEqual({
    date: '2026-07-08',
    gamesPlayed: 100,
    failedGames: 2,
    botCount: 3,
    champion: 'Healthy',
    flagged,
    standings: [
      { name: 'Healthy', elo: 1350, wins: 10, errors: 2 },
      { name: 'Newcomer', elo: 1300, wins: 10, errors: 2 },
    ],
  });
});

it('requires an explicit flag check and never crowns an excluded bot', () => {
  expect(() => publish()).toThrow(/flagged/);
  expect(publish([]).entry).toMatchObject({ champion: bots[0].name, flagged: [] });
  const all = publish(bots.map(bot => ({ ...bot, errorFraction: 1 })));
  expect(all.leaderboard.bots).toEqual([]);
  expect(all.entry).toMatchObject({ champion: null, standings: [] });
  expect(all.entry.flagged).toHaveLength(3);
});
