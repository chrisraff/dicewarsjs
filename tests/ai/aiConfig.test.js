import * as ai from '../../src/ai/index.js';
import { BUILT_IN_ROSTER, COMPETITIVE_ROSTER } from '../../src/arena/competitiveRoster.js';

it('allows a retry after a loader resolves without its named export', async () => {
  const strategy = ai.getAIById('ai_example');
  strategy.implementation = null;
  const loader = vi.spyOn(strategy, 'loader').mockResolvedValueOnce(undefined);
  await expect(ai.getAIImplementation(strategy.id)).rejects.toThrow('ai_example');
  loader.mockRestore();
  expect(await ai.getAIImplementation(strategy.id)).toBeTypeOf('function');
});

it('lists personas first, followed by competitive heuristics and the two Easy bots', () => {
  const ids = entries => entries.map(entry => entry.id);
  const { selfPlay, general } = ai.getAIStrategiesByCategory();
  expect(ids(selfPlay)).toEqual(['ai_conqueror', 'ai_blitz', 'ai_survivor']);
  expect(ids(selfPlay)).toEqual(ids(BUILT_IN_ROSTER.filter(b => b.persona)));
  expect(ids([...selfPlay, ...general])).toEqual([
    ...ids(COMPETITIVE_ROSTER),
    'ai_defensive',
    'ai_example',
  ]);
  expect(ids(ai.getAllAIStrategies().filter(b => b.hidden))).toEqual(['ai_expectimax']);
  expect(ids(BUILT_IN_ROSTER.filter(b => b.hidden && ai.AI_STRATEGIES[b.id])).sort()).toEqual([
    'ai_defensive',
    'ai_example',
    'ai_expectimax',
  ]);
});

it('resolves every registered loader through the public entry point and caches its bot', async () => {
  for (const { id, loader } of ai.getAllAIStrategies()) {
    expect(ai[`load_${id}`]).toBe(loader);
    const [bot, otherSeat] = await Promise.all([
      ai.getAIImplementation(id),
      ai.getAIImplementation(id),
    ]);
    expect(typeof bot).toBe('function');
    expect(otherSeat).toBe(bot);
    expect(await ai.getAIImplementation(id)).toBe(bot);
  }
  for (const id of ['unknown', 'constructor', '__proto__']) {
    expect(ai.getAIById(id)).toBe(ai.AI_STRATEGIES.ai_default);
  }
  expect(await ai.getAIImplementation('unknown')).toBe(await ai.getAIImplementation('ai_default'));
});
