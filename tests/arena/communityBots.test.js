import registry from '../../community-bots/registry.json';
import { getCommunityBotList, loadCommunityBot } from '../../src/arena/communityBots.js';
import { adaptModernBot } from '../../src/arena/modernBotAdapter.js';
import { runFullAITurn, createGame } from '../../src/engine/index.js';

it('offers active registry entries to the picker and rejects unknown IDs', () => {
  const active = registry.filter(bot => bot.active !== false);
  expect(getCommunityBotList()).toEqual(
    active.map(({ id, name, author, description }) => ({ id, name, author, description }))
  );
  expect(() => loadCommunityBot('nobody/does-not-exist')).toThrow(/Unknown community bot/);
});

// The three example bots choose different attacks on this board. Exercise the
// bundled sources and adapter without evaluating arbitrary new submissions here.
it.each([
  ['connector', 1, 9],
  ['berserker', 29, 28],
  ['giant-slayer', 29, 27],
])('loads %s once and plays its own strategy through the engine', (name, from, to) => {
  const id = `bigintersmind/${name}`;
  const fn = loadCommunityBot(id);
  expect(loadCommunityBot(id)).toBe(fn);
  const game = createGame({ seed: 3, playerCount: 4 });
  const { history } = runFullAITurn(game, adaptModernBot(fn, name));
  expect(history[0]).toMatchObject({ type: 'ATTACK', from, to });
  expect(history.at(-1).type).toBe('END_TURN');
});
