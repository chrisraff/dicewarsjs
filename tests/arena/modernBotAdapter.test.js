import { createGame, getValidMoves, runAI, runFullAITurn } from '../../src/engine/index.js';
import { adaptModernBot } from '../../src/arena/modernBotAdapter.js';

afterEach(() => vi.restoreAllMocks());

it('routes a sanitized current-seat observation to the bot and applies its choice once', () => {
  const game = createGame({ seed: 3, playerCount: 3 });
  const [{ from, to }] = getValidMoves(game);
  const decide = vi.fn().mockReturnValueOnce({ from, to, private: true }).mockReturnValue(null);
  const bot = adaptModernBot(decide, 'test bot');
  const result = runFullAITurn(game, bot);
  expect(bot.name).toBe('test bot');
  const [[first], [second]] = decide.mock.calls;
  expect(first.myPlayer).toBe(game.turnOrder[0]);
  expect(first.rngState).toBeUndefined();
  expect(second.myAreas.find(a => a.id === from).dice).toBe(1);
  expect(result.history).toEqual([
    { type: 'ATTACK', from, to, result: expect.any(Object) },
    { type: 'END_TURN' },
  ]);
});

it('accepts the pass sentinel and reports invalid moves or bot errors without crashing play', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const game = createGame({ seed: 11, playerCount: 2 });
  const run = fn => runAI(game, adaptModernBot(fn));
  expect(run(() => ({ from: 0, to: 0 }))).toBeNull();
  expect(warn).not.toHaveBeenCalled();
  expect(run(() => ({ from: 5, to: 0 }))).toBeNull();
  expect(warn).toHaveBeenLastCalledWith(expect.stringContaining('out-of-range'));
  expect(run(() => ({ from: '5', to: 1 }))).toBeNull();
  expect(warn).toHaveBeenLastCalledWith(expect.stringContaining('malformed'));
  expect(
    run(() => {
      throw new Error('broken bot');
    })
  ).toBeNull();
  expect(warn).toHaveBeenLastCalledWith(expect.stringContaining('broken bot'));
});
