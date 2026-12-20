// A static import also downloads and unpacks the entire model in the worker.
vi.mock('../../src/ai/bcPolicyWeights.js', () => {
  throw new Error('The BC evaluation model must stay out of browser matches');
});
vi.mock('../../src/ai/ppoPolicyWeights.js', () => {
  throw new Error('The PPO evaluation model must stay out of browser matches');
});

it('loads the playable field without importing evaluation weights', async () => {
  const { PLAYER_VISIBLE_BOTS } = await import('../../src/arena/competitiveBots.js');
  const { COMPETITIVE_ROSTER } = await import('../../src/arena/competitiveRoster.js');
  expect(PLAYER_VISIBLE_BOTS.map(bot => bot.id)).toEqual(COMPETITIVE_ROSTER.map(bot => bot.id));
  for (const bot of PLAYER_VISIBLE_BOTS) expect(bot.fn).toBeTypeOf('function');
});
