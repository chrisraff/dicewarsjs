import { adaptLegacyBot } from '../../src/arena/legacyBotAdapter.js';
import { createBotState } from '../../src/arena/botState.js';
import { createGame, isValidAttack } from '../../src/engine/index.js';
import { BUILT_IN_BOTS } from '../../src/arena/builtInBots.js';

afterEach(() => vi.restoreAllMocks());

it('keeps the ninth seat playable for every legacy bot without a silent forfeit', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  for (const count of [4, 9]) {
    const state = createGame({ seed: 7, playerCount: count });
    const seat = count - 1;
    const view = { ...state, currentPlayerIndex: state.turnOrder.indexOf(seat) };
    for (const bot of BUILT_IN_BOTS.filter(
      b => !b.persona && !['ai_ppo', 'ai_bc'].includes(b.id)
    )) {
      const move = bot.fn(createBotState(view, seat));
      if (move) expect(isValidAttack(view, move.from, move.to)).toBe(true);
    }
  }
  expect(warn).not.toHaveBeenCalled();
});

it('passes through the decision stream, pads unused seats and translates legacy choices', () => {
  const state = createGame({ seed: 42, playerCount: 4 });
  const actor = state.turnOrder[0];
  const botState = createBotState(state, actor);
  let view;
  const bot = adaptLegacyBot(game => {
    game.set_area_tc(game.get_pn());
    view = game;
    game.area_from = 1;
    game.area_to = 2;
    return 1;
  }, 'probe');
  expect(bot.name).toBe('probe');
  expect(bot(botState)).toEqual({ from: 1, to: 2 });
  expect(view.random).toBe(botState.random);
  expect(view.get_pn()).toBe(actor);
  expect(view.player).toHaveLength(8);
  expect(view.adat[0]).toMatchObject({ size: 0, arm: -1 });
  expect(adaptLegacyBot(() => 0)(botState)).toBeNull();
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  expect(
    adaptLegacyBot(() => {
      throw new Error('broken');
    })(botState)
  ).toBeNull();
  expect(warn).toHaveBeenCalledWith(expect.stringContaining('broken'));
});
