import { runMatch } from '../../src/arena/matchRunner.js';
import { rotatedField } from './ppo-gate-core.mjs';
import { makeCapture, profileGameFromCapture, reduceRun, AXES } from './behavior-core.mjs';

export const nullRun = () => Object.fromEntries(AXES.map(a => [a, null]));
export const isForcedEnd = s => s.errors > 0 || s.invalidMoves > 0 || s.maxMovesHit > 0;
export const sweepStride = games => Math.max(1_000_000, games * 1000);

// Both A/A arms and every profiled bot use the same seed blocks. Play each
// map in every seat, keeping null placeholders for fully quarantined runs.
export function sweepBot(
  bot,
  {
    opponents,
    runCount,
    gamesPerRun,
    stride = sweepStride(gamesPerRun),
    quarantine = true,
    progress,
  } = {}
) {
  const field = [bot, ...opponents];
  const perRun = [];
  let played = 0;
  let quarantined = 0;
  for (let run = 0; run < runCount; run++) {
    const profiles = [];
    for (let game = 1; game <= gamesPerRun; game++) {
      const seed = run * stride + game;
      for (let seat = 0; seat < field.length; seat++) {
        const bots = rotatedField(field, seat);
        const { capture, onTurn } = makeCapture(seat);
        try {
          const result = runMatch({ bots, seed, onTurn, recordHistory: false });
          played++;
          if (quarantine && result.botStats.some(isForcedEnd)) quarantined++;
          else profiles.push(profileGameFromCapture(result, seat, capture));
        } catch (cause) {
          throw new Error(
            `match failed (bot=${bot.name} seed=${seed} rot=${seat}): ${cause.message}`,
            { cause }
          );
        }
      }
    }
    perRun.push(profiles.length ? reduceRun(profiles) : nullRun());
    progress?.(run, runCount);
  }
  return { perRun, played, quarantined };
}

export function runSweep(bot, options, label = bot.name) {
  const result = sweepBot(bot, {
    ...options,
    progress: (i, total) => process.stderr.write(`\r  ${label}: run ${i + 1}/${total}`),
  });
  process.stderr.write('\n');
  return result;
}
