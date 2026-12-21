import { createLegacyGameView, runAI, runFullAITurn } from '../../src/engine/AIAdapter.js';
import { applyAction, getValidMoves } from '../../src/engine/StateManager.js';
import { createGame } from '../../src/engine/GameRunner.js';
import { createBotState } from '../../src/arena/botState.js';

afterEach(() => vi.restoreAllMocks());

it('exposes the acting seat, board and arena random stream on a disposable legacy view', () => {
  const state = createGame({ seed: 42, playerCount: 4 });
  const seat = state.turnOrder[0];
  const view = createLegacyGameView(state);
  const arena = createBotState(state, seat);
  expect(view.get_pn()).toBe(seat);
  view.set_area_tc(seat);
  expect(view.player).toHaveLength(8);
  expect(view.jun).toEqual([...state.turnOrder, 4, 5, 6, 7]);
  for (const p of state.players) {
    expect(view.player[p.id]).toMatchObject({
      area_c: p.territoryCount,
      dice_c: p.diceCount,
      area_tc: p.largestGroup,
      stock: p.stock,
    });
  }
  expect(view.AREA_MAX).toBe(state.areas.length);
  for (const a of state.areas) {
    expect(view.adat[a.id]).toEqual({
      size: a.size,
      arm: a.owner,
      dice: a.dice,
      join: state.areas.map(other => Number(a.neighborAreaIds.includes(other.id))),
    });
  }
  for (let i = 0; i < 8; i++) expect(view.random()).toBe(arena.random());
  view.adat[1].dice = 99;
  view.jun[0] = -1;
  view.player[0].area_c = 0;
  expect(state).toEqual(createGame({ seed: 42, playerCount: 4 }));
});

it('limits the number of decisions and still reinforces after a legal attack', () => {
  const state = createGame({ seed: 42 });
  const { from, to } = getValidMoves(state)[0];
  const play = vi.fn(game => {
    game.area_from = from;
    game.area_to = to;
    return 1;
  });
  const attack = applyAction(state, { type: 'ATTACK', from, to });
  const after = runFullAITurn(state, play, { maxMoves: 1 });
  expect(play).toHaveBeenCalledTimes(1);
  expect(after).toEqual(applyAction(attack, { type: 'END_TURN' }));
  expect(state.history).toEqual([]);
});

it('ends a bad turn and warns only on unexpected results or illegal targets', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const state = createGame({ seed: 1 });
  expect(runAI(state, () => 0)).toBeNull();
  expect(runAI(state, () => undefined)).toBeNull();
  expect(warn).not.toHaveBeenCalled();
  expect(runAI(state, () => 1)).toBeNull();
  expect(warn).toHaveBeenCalledWith(expect.stringContaining('unexpected value'));
  const result = runFullAITurn(state, game => {
    game.area_from = 99;
    game.area_to = 1;
    return 1;
  });
  expect(result.history).toEqual([{ type: 'END_TURN' }]);
  expect(warn).toHaveBeenCalledWith(expect.stringContaining('invalid move'));
});

it('contains a strategy exception but surfaces broken adapter contracts', () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  const state = createGame({ seed: 1 });
  const fails = exception => () => {
    throw exception;
  };
  expect(runAI(state, fails(new Error('bad bot')))).toBeNull();
  expect(error).toHaveBeenCalledWith(expect.stringContaining('bad bot'));
  for (const exception of [new RangeError(), new TypeError(), new ReferenceError()]) {
    expect(() => runAI(state, fails(exception))).toThrow(/AI adapter error/);
  }
  const modern = Object.assign(fails(new Error('bad view')), { __modernBot: true });
  expect(() => runAI(state, modern)).toThrow(/Modern bot adapter error/);
});
