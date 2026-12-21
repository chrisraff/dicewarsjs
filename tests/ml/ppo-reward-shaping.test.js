import { createRewardShapingTracker } from '../../scripts/lib/ppo-reward-shaping.mjs';

function stateWith(...eliminated) {
  return { players: [0, 1, 2, 3].map(id => ({ id, eliminated: eliminated.includes(id) })) };
}

it('reports net territory change since the previous frame', () => {
  const tracker = createRewardShapingTracker(0);
  const deltas = [7, 10, 8, 8].map(count => tracker.frameSignals(count).deltaTerritory);
  expect(deltas).toEqual([0, 3, -2, 0]);
});

it('credits new eliminations once, on the responsible turn, up through the terminal frame', () => {
  const tracker = createRewardShapingTracker(0);
  tracker.reset(stateWith(2));
  tracker.frameSignals(8);
  tracker.recordTurn(stateWith(2), 0);
  tracker.recordTurn(stateWith(2, 3), 1);
  expect(tracker.frameSignals(8).elimsByLearner).toBe(0);
  tracker.recordTurn(stateWith(1, 2, 3), 0);
  tracker.recordTurn(stateWith(1, 2, 3), 0);
  expect(tracker.frameSignals(31)).toEqual({ deltaTerritory: 23, elimsByLearner: 1 });
  expect(tracker.frameSignals(31).elimsByLearner).toBe(0);
});

it('resets pending kills, prior casualties and territory count between games', () => {
  const tracker = createRewardShapingTracker(0);
  tracker.frameSignals(9);
  tracker.recordTurn(stateWith(1), 0);
  tracker.reset(stateWith());
  expect(tracker.frameSignals(2)).toEqual({ deltaTerritory: 0, elimsByLearner: 0 });
  tracker.recordTurn(stateWith(1, 2), 0);
  expect(tracker.frameSignals(7).elimsByLearner).toBe(2);
});
