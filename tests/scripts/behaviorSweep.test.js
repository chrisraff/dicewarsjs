import { vi } from 'vitest';
import { runMatch } from '../../src/arena/matchRunner.js';
import { sweepBot } from '../../scripts/lib/behavior-sweep.mjs';
import { AXES } from '../../scripts/lib/behavior-core.mjs';

vi.mock('../../src/arena/matchRunner.js', async original => ({
  ...(await original()),
  runMatch: vi.fn(),
}));

const bot = { name: 'Profiled' };
const options = {
  opponents: [{ name: 'B' }, { name: 'C' }],
  runCount: 2,
  gamesPerRun: 2,
  stride: 1000,
};

function sweep(forced = {}, quarantine = true) {
  const schedule = [];
  runMatch.mockImplementation(({ seed, bots }) => {
    const seat = bots.indexOf(bot);
    schedule.push([seed, seat]);
    // Only the profiled seat wins. Another seat can still spoil the game.
    return {
      winner: seat,
      turnCount: 1,
      botStats: [{ playerIndex: seat, placement: 1, attacksMade: 0 }, { [forced[seed]]: 1 }],
    };
  });
  return { ...sweepBot(bot, { ...options, quarantine }), schedule };
}

it('pairs identical seed blocks and tracks the profiled bot through every rotated seat', () => {
  const first = sweep();
  expect(first.schedule).toEqual([1, 2, 1001, 1002].flatMap(seed => [0, 1, 2].map(i => [seed, i])));
  expect(first.perRun.map(r => r.winPct)).toEqual([100, 100]);
  expect(first.played).toBe(12);
  expect(sweep()).toEqual(first);
  for (const [config] of runMatch.mock.calls) {
    expect(config.recordHistory).toBe(false);
    expect(config.onStep).toBeUndefined();
  }
});

it('quarantines any forced end and preserves empty seed blocks as null placeholders', () => {
  const forced = { 1: 'errors', 2: 'invalidMoves', 1001: 'maxMovesHit' };
  const run = sweep(forced);
  expect(run.quarantined).toBe(9);
  expect(run.perRun[0]).toEqual(Object.fromEntries(AXES.map(a => [a, null])));
  expect(run.perRun[1].winPct).toBe(100);
  expect(sweep(forced, false)).toMatchObject({
    quarantined: 0,
    perRun: [{ winPct: 100 }, { winPct: 100 }],
  });
});
