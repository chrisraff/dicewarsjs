import { COMPETITIVE_ROSTER } from '../../src/arena/competitiveRoster.js';
import { runCompetition } from '../../src/arena/competition.js';
import { loadCompetitiveBots } from '../../src/arena/competitiveBots.js';

// A mock fails the same way a missing chunk would, before the match can start.
const imports = vi.hoisted(() =>
  vi.fn(name => {
    if (name !== 'decoder') throw new Error(`Failed to download ${name}`);
  })
);
vi.mock('../../src/ai/bcPolicyWeights.js', () => imports('BC'));
vi.mock('../../src/ai/ppoPolicyWeights.js', () => imports('PPO'));
vi.mock('../../src/ai/blitzPolicyWeights.js', () => imports('Blitz'));
vi.mock('../../src/ai/conquerorPolicyWeights.js', () => imports('Conqueror'));
vi.mock('../../src/ai/survivorPolicyWeights.js', () => imports('Survivor'));
vi.mock('../../src/ai/unpackPolicyWeights.js', async importOriginal => {
  imports('decoder');
  return importOriginal();
});

const entry = id => COMPETITIVE_ROSTER.find(bot => bot.id === id);
const request = { mode: 'arena', botIds: ['ai_default', 'ai_lookahead'], games: 1, baseSeed: 7 };

afterEach(() => {
  vi.restoreAllMocks();
  imports.mockClear();
});

it('runs a match with no policy or decoder downloads', async () => {
  const result = await runCompetition(request);
  expect(result).toMatchObject({ totalGames: 1, failedGames: 0, flagged: [] });
  expect(imports).not.toHaveBeenCalled();
});

it('validates the entire request before loading any selected model', async () => {
  const botIds = ['ai_conqueror', 'ai_default'];
  await expect(runCompetition({ ...request, botIds, mode: 'bad' })).rejects.toThrow(/format/);
  await expect(runCompetition({ ...request, botIds, games: 0 })).rejects.toThrow(/game count/);
  expect(imports).not.toHaveBeenCalled();
});

it.each(['Conqueror', 'Blitz', 'Survivor'])(
  'loads only the model seated for %s and keeps the failure cause',
  async name => {
    const botIds = [`ai_${name.toLowerCase()}`, 'ai_default'];
    const progress = vi.fn();
    await expect(runCompetition({ ...request, botIds }, progress)).rejects.toMatchObject({
      message: expect.stringContaining(`Couldn’t load ${name}. Reload`),
      cause: expect.any(Error),
    });
    expect(imports.mock.calls.flat().filter(id => id !== 'decoder')).toEqual([name]);
    expect(progress).not.toHaveBeenCalled();
  }
);

it('retries failed loads, keeps caller order and shares successful bindings', async () => {
  vi.resetModules();
  const { modernBots, loadCompetitiveBots: load } = await import(
    '../../src/arena/competitiveBots.js'
  );
  const bot = entry('ai_blitz');
  const cause = new TypeError('Failed to fetch dynamically imported module');
  const fn = vi.fn();
  const loader = vi.spyOn(modernBots, bot.id).mockRejectedValueOnce(cause).mockResolvedValue(fn);
  await expect(load([bot])).rejects.toMatchObject({ cause });
  const [first, second] = await load([entry('ai_default'), bot]);
  expect(first.id).toBe('ai_default');
  expect(second.fn).toBe(fn);
  expect((await load([bot]))[0]).toBe(second);
  expect(loader).toHaveBeenCalledTimes(2);
});

it('rejects a missing implementation', async () => {
  await expect(loadCompetitiveBots([{ id: 'ai_unknown' }])).rejects.toThrow('ai_unknown');
});

it('refuses to load a competitive roster with a missing loader', async ({ onTestFinished }) => {
  vi.resetModules();
  vi.doMock('../../src/arena/competitiveRoster.js', () => ({
    COMPETITIVE_ROSTER: [{ id: 'ai_new', name: 'New' }],
  }));
  onTestFinished(() => {
    vi.doUnmock('../../src/arena/competitiveRoster.js');
    vi.resetModules();
  });
  await expect(import('../../src/arena/competitiveBots.js')).rejects.toThrow('ai_new');
});
