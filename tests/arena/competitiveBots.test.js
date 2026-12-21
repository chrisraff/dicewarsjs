/*
 * The competition worker loads bots on demand, so a run downloads only the
 * policy nets it seats (#223). Each mocked weight module throws on import: a
 * static import anywhere on the worker's path, or a loader that reaches for the
 * wrong net, fails these tests.
 */
vi.mock('../../src/ai/bcPolicyWeights.js', () => {
  throw new Error('The BC evaluation model must stay out of browser matches');
});
vi.mock('../../src/ai/ppoPolicyWeights.js', () => {
  throw new Error('The PPO evaluation model must stay out of browser matches');
});
vi.mock('../../src/ai/conquerorPolicyWeights.js', () => {
  throw new Error('Conqueror was not seated');
});
vi.mock('../../src/ai/blitzPolicyWeights.js', () => {
  throw new Error('Blitz was not seated');
});
vi.mock('../../src/ai/survivorPolicyWeights.js', () => {
  throw new Error('Survivor was not seated');
});

const roster = async () =>
  (await import('../../src/arena/competitiveRoster.js')).COMPETITIVE_ROSTER;
const entries = async (...ids) => (await roster()).filter(bot => ids.includes(bot.id));

describe('competition bot loading', () => {
  it('runs Default against Lookahead without loading a persona net', async () => {
    const { runCompetition } = await import('../../src/arena/competition.js');
    const result = await runCompetition({
      mode: 'arena',
      botIds: ['ai_default', 'ai_lookahead'],
      games: 1,
      baseSeed: 7,
    });
    expect(result.totalGames + result.failedGames).toBe(1);
    expect(result.bots.map(bot => bot.name).sort()).toEqual(['Default', 'Lookahead']);
  });

  // Every persona net throws here, so a seated persona's load fails, naming the
  // one net it reached for. Vitest wraps a throwing mock factory one level up.
  it.each([
    ['ai_conqueror', 'Conqueror'],
    ['ai_blitz', 'Blitz'],
    ['ai_survivor', 'Survivor'],
  ])('reaches only for its own net when %s is seated', async (id, name) => {
    const { loadCompetitiveBots } = await import('../../src/arena/competitiveBots.js');
    await expect(loadCompetitiveBots(await entries(id))).rejects.toMatchObject({
      cause: { message: `${name} was not seated` },
    });
  });

  it('asks the player to reload when a seated bot fails to load', async () => {
    const { runCompetition } = await import('../../src/arena/competition.js');
    const run = runCompetition({
      mode: 'arena',
      botIds: ['ai_conqueror', 'ai_default'],
      games: 1,
      baseSeed: 7,
    });
    await expect(run).rejects.toThrow('Couldn’t load the bots. Reload the page and try again.');
    // The cause survives for the worker's log.
    await expect(run.catch(err => err.cause)).resolves.toMatchObject({
      cause: { message: 'Conqueror was not seated' },
    });
  });

  it('validates the request before loading any bot', async () => {
    const { runCompetition } = await import('../../src/arena/competition.js');
    const request = { botIds: ['ai_conqueror', 'ai_default'], games: 1, baseSeed: 7 };
    await expect(runCompetition({ ...request, mode: 'unknown' })).rejects.toThrow(/format/);
    await expect(runCompetition({ ...request, mode: 'arena', games: 0 })).rejects.toThrow(
      /game count/
    );
  });

  it('binds each bot once and keeps the given order', async () => {
    const { loadCompetitiveBots } = await import('../../src/arena/competitiveBots.js');
    // The roster lists Lookahead before Strategist; ask for them reversed.
    const reversed = (await entries('ai_lookahead', 'ai_strategist')).reverse();
    const [strategist, lookahead] = await loadCompetitiveBots(reversed);
    expect([strategist.id, lookahead.id]).toEqual(['ai_strategist', 'ai_lookahead']);
    const [again] = await loadCompetitiveBots(await entries('ai_strategist'));
    expect(again).toBe(strategist);
  });

  it('rejects an entry with no implementation', async () => {
    const { loadCompetitiveBots } = await import('../../src/arena/competitiveBots.js');
    await expect(loadCompetitiveBots([{ id: 'ai_unknown', name: 'Unknown' }])).rejects.toThrow(
      'Missing built-in bot implementation: ai_unknown'
    );
  });

  it('refuses to load when a playable bot has no loader', async () => {
    vi.resetModules();
    vi.doMock('../../src/arena/competitiveRoster.js', () => ({
      COMPETITIVE_ROSTER: [{ id: 'ai_new', name: 'New' }],
    }));
    await expect(import('../../src/arena/competitiveBots.js')).rejects.toThrow(
      'Competitive bot(s) with no loader in competitiveBots.js: ai_new'
    );
    vi.doUnmock('../../src/arena/competitiveRoster.js');
    vi.resetModules();
  });
});
