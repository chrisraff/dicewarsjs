import { createGame } from '../../src/engine/GameRunner.js';
import { runMatch } from '../../src/arena/matchRunner.js';
import { BUILT_IN_BOTS } from '../../src/arena/builtInBots.js';

it('requires a finite seed for training and allows automatic seeding for ordinary games', () => {
  for (const seed of [undefined, null, NaN, Infinity, '42']) {
    expect(() => createGame({ recordHistory: false, seed })).toThrow(/numeric config.seed/);
  }
  expect(createGame().config).toMatchObject({ seed: expect.any(Number), recordHistory: true });
  expect(createGame({ recordHistory: false, seed: 0 }).config.seed).toBe(0);
});

it('leaves play and final RNG state unchanged when training skips the history', () => {
  const bots = BUILT_IN_BOTS.filter(b =>
    ['ai_default', 'ai_lookahead', 'ai_expectimax', 'ai_adaptive'].includes(b.id)
  );
  const play = (seed, recordHistory) => runMatch({ bots, seed, recordHistory, maxTurns: 100 });
  const saved = play(42);
  expect(saved.finalState.history.length).toBeGreaterThan(0);
  expect(play(42, false)).toEqual({
    ...saved,
    finalState: {
      ...saved.finalState,
      history: [],
      config: { ...saved.finalState.config, recordHistory: false },
    },
  });
  expect(play(43, false).finalState.areas).not.toEqual(saved.finalState.areas);
});
