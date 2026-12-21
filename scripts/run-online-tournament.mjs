#!/usr/bin/env node
// npm run tournament -- --games 100
import fs from 'node:fs';
import path from 'node:path';
import { runArena } from '../src/arena/arenaRunner.js';
import { createReplay } from '../src/arena/replayFormat.js';
import { buildTournamentField } from './lib/tournament-field.mjs';
import { tournamentReport } from './lib/online-tournament.mjs';
import { cliArgs, integerArg, ROOT, cliError, printTable, displayPath } from './lib/cli-args.mjs';

const data = path.join(ROOT, 'public', 'data');
const replayDir = path.join(data, 'replays');
const communityDir = path.join(ROOT, 'community-bots');
const leaderboardPath = path.join(data, 'leaderboard.json');
const historyPath = path.join(data, 'tournament-history.json');
const maxReplays = 10;
const gameCount = integerArg(cliArgs(['games']), 'games', 100);

function readJson(file, fallback) {
  if (!fs.existsSync(file)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    cliError(`Cannot read ${displayPath(file)}: ${err.message}`);
  }
}

// Read and check the previous results before replacing any published data.
const history = readJson(historyPath, []);
const last = readJson(leaderboardPath, { bots: [] });
const registry = readJson(path.join(communityDir, 'registry.json'), []);
if (!Array.isArray(history) || !Array.isArray(last?.bots) || !Array.isArray(registry)) {
  cliError('Invalid tournament history, leaderboard or community registry.');
}
const previous = {
  tournamentCount: last.tournamentCount ?? 0,
  totalGamesPlayed: last.totalGamesPlayed ?? 0,
  ratings: Object.fromEntries(last.bots.map(bot => [bot.name, bot.elo])),
};
const { bots, authorByName } = buildTournamentField({
  registry,
  communityDir,
  onWarn: console.warn,
  onLoad: name => console.log(`  Loaded community bot: ${name}`),
});
const names = bots.map(bot => bot.name);
console.log(`Running tournament: ${gameCount} games with ${bots.length} bots`);

const today = new Date();
const dateSeed = today.getFullYear() * 10000 + (today.getMonth() + 1) * 100 + today.getDate();
const recordings = [];
const result = runArena({
  bots,
  gameCount,
  baseSeed: dateSeed,
  initialRatings: previous.ratings,
  retainMatches: false,
  recordHistory: false,
  recordTrajectory: true,
  onGameComplete(i, match) {
    // Keep only compact replays of the longest decisive games. Earlier
    // seeds win ties, including a tie for the last slot.
    if (
      match &&
      match.winner !== null &&
      match.turnCount > 5 &&
      (recordings.length < maxReplays || match.turnCount > recordings.at(-1).metadata.turnCount)
    ) {
      recordings.push(createReplay(match, names));
      recordings.sort((a, b) => b.metadata.turnCount - a.metadata.turnCount);
      if (recordings.length > maxReplays) recordings.pop();
    }
    if ((i + 1) % 10 === 0 || i + 1 === gameCount)
      process.stdout.write(`\rGames: ${i + 1}/${gameCount}`);
  },
});
if (result.aborted || !result.totalGames)
  cliError(`Tournament failed (${result.failedGames} failed games).`);

const replays = recordings.map(({ metadata }, i) => ({
  file: `replay-${i + 1}.json`,
  bots: metadata.bots,
  winner: metadata.bots[metadata.winner],
  turns: metadata.turnCount,
}));
const { leaderboard, entry, excluded } = tournamentReport({
  result,
  previous,
  authorByName,
  replays,
  updatedAt: today.toISOString(),
});
if (excluded.size)
  console.warn(
    `Excluding flagged bots from the leaderboard and ELO seeding: ${[...excluded].join(', ')}`
  );

fs.mkdirSync(replayDir, { recursive: true });
for (const [i, replay] of recordings.entries()) {
  fs.writeFileSync(path.join(replayDir, replays[i].file), JSON.stringify(replay));
}
fs.writeFileSync(leaderboardPath, JSON.stringify(leaderboard, null, 2));
fs.writeFileSync(historyPath, JSON.stringify([...history, entry].slice(-90), null, 2));
for (const file of fs.readdirSync(replayDir)) {
  if (/^replay-\d+\.json$/.test(file) && !replays.some(r => r.file === file))
    fs.unlinkSync(path.join(replayDir, file));
}

console.log('\n\nResults:\n');
printTable([
  ['Rank', 'Bot', 'ELO', 'Wins', 'Win%', 'Avg Place', 'Atk Win%'],
  ...result.bots.map((b, i) => [
    String(i + 1),
    excluded.has(b.name) ? `${b.name} ⚠` : b.name,
    String(Math.round(b.elo)),
    String(b.wins),
    `${((100 * b.wins) / (b.gamesPlayed || 1)).toFixed(1)}%`,
    String(b.avgPlacement),
    `${(100 * b.attackWinRate).toFixed(1)}%`,
  ]),
]);
console.log(`\nLeaderboard saved to ${displayPath(leaderboardPath)}`);
console.log(`${replays.length} replay(s) saved to ${displayPath(replayDir)}/`);
