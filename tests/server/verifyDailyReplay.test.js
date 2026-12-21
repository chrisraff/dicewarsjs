import {
  verifyDailyReplay,
  MAX_GAME_TURNS,
  MAX_REPLAY_ACTIONS,
} from '../../src/game/verifyDailyReplay.js';
import { createGame } from '../../src/engine/GameRunner.js';
import { applyAction } from '../../src/engine/StateManager.js';
import { MAX_CONSECUTIVE_INVALID } from '../../src/engine/constants.js';
import * as bots from '../../src/engine/AIAdapter.js';
import * as daily from '../../src/game/dailyChallenge.js';
import { BOARD, playDailyGame, throughTurn } from './dailyReplayFixture.js';

const ELIMINATION_BOARD = '2026-09-03';
const pass = { type: 'END_TURN' };
let win, slowWin, loss, elimination;
let seats;
beforeAll(async () => {
  win = await playDailyGame();
  slowWin = await playDailyGame({ margin: 2 });
  loss = await playDailyGame({ margin: 3 });
  elimination = await playDailyGame({ date: ELIMINATION_BOARD, spectateToEnd: true });

  // Find real human and bot moves without assuming a particular starting seat.
  let state = createGame({ ...win.replay.config, recordHistory: false });
  seats = win.replay.actions.map(action => {
    const seat = state.turnOrder[state.currentPlayerIndex];
    state = applyAction(state, action);
    return seat;
  });
});
afterEach(() => vi.restoreAllMocks());

function score({ journal: { won, turns, attacks, captures } }) {
  return { ok: true, drew: false, won, turns, attacks, captures };
}

function replace(replay, index, action) {
  expect(index).toBeGreaterThanOrEqual(0);
  const actions = [...replay.actions];
  actions[index] = action;
  return { ...replay, actions };
}

function expectRejection(replay, code, message, date = BOARD) {
  expect(verifyDailyReplay(date, replay)).toMatchObject({
    ok: false,
    code,
    message: expect.stringMatching(message),
  });
}

it('reproduces the browser journal for two wins and a loss on one board', () => {
  expect(win.journal.won).toBe(true);
  expect(slowWin.journal.won).toBe(true);
  expect(slowWin.journal.turns).toBeGreaterThan(win.journal.turns);
  expect(loss.journal.won).toBe(false);
  for (const game of [win, slowWin, loss]) {
    expect(game.replay.config.seed).toBe(daily.createDailyChallenge(BOARD).seed);
    expect(verifyDailyReplay(BOARD, game.replay)).toEqual(score(game));
  }
});

it('freezes the loss at elimination whether spectating stops immediately, on the cap, or at conquest', () => {
  const {
    replay,
    eliminatedAt: { count, turns },
  } = elimination;
  const expected = score(elimination);
  expect(expected.won).toBe(false);
  expect(count).toBeGreaterThan(0);
  const atLoss = { ...replay, actions: replay.actions.slice(0, count) };
  const maxTurns = turns + 3;
  const capped = throughTurn(replay, maxTurns);
  expect(capped.actions.length).toBeGreaterThan(count);
  expect(verifyDailyReplay(ELIMINATION_BOARD, atLoss)).toEqual(expected);
  expect(verifyDailyReplay(ELIMINATION_BOARD, capped, { maxTurns })).toEqual(expected);
  expect(verifyDailyReplay(ELIMINATION_BOARD, replay)).toEqual(expected);
  expectRejection(replace(replay, count, null), 'unverifiable', /opponent/i, ELIMINATION_BOARD);
});

it('requires the actual turn cap for a draw and rejects actions after either terminal condition', () => {
  const maxTurns = 12;
  const stalled = throughTurn(win.replay, maxTurns);
  expect(verifyDailyReplay(BOARD, stalled, { maxTurns })).toMatchObject({
    ok: true,
    won: false,
    drew: true,
  });
  expectRejection(stalled, 'not_finished', /abandoned/);
  expect(verifyDailyReplay(BOARD, win.replay, { maxTurns })).toMatchObject({
    ok: false,
    code: 'unverifiable',
  });
  const padded = { ...win.replay, actions: [...win.replay.actions, pass] };
  expectRejection(padded, 'unverifiable', /after the game ended/);
});

it('applies the controller retry limit to invalid opponent decisions', () => {
  const run = vi.spyOn(bots, 'runAI').mockReturnValue({ from: 9999, to: 9998 });
  const replay = { ...win.replay, actions: Array(4).fill(pass) };
  expect(verifyDailyReplay(BOARD, replay, { maxTurns: 4 })).toMatchObject({ ok: true, drew: true });
  expect(run).toHaveBeenCalledTimes(3 * MAX_CONSECUTIVE_INVALID);
});

it('rejects edited opponent attacks, early passes and extra opponent moves', () => {
  const { replay } = win;
  const index = type => seats.findIndex((seat, i) => seat !== 0 && replay.actions[i].type === type);
  const attack = index('ATTACK');
  const original = replay.actions[attack];
  for (const action of [{ ...original, to: original.from }, pass]) {
    expectRejection(replace(replay, attack, action), 'unverifiable', /does not match/);
  }
  expectRejection(replace(replay, index('END_TURN'), original), 'unverifiable', /turn to end/);
});

it('checks human action shape and delegates illegal attacks to the engine', () => {
  const { replay } = win;
  const index = seats.findIndex((seat, i) => seat === 0 && replay.actions[i].type === 'ATTACK');
  const attack = replay.actions[index];
  for (const [action, error] of [
    [null, /Malformed action/],
    [{ type: 'TELEPORT' }, /Unknown action type "TELEPORT"/],
    [{ ...attack, to: attack.from }, /Illegal move/],
    [{ ...attack, from: 9999, to: 9998 }, /Illegal move/],
  ]) {
    expectRejection(replace(replay, index, action), 'unverifiable', error);
  }
});

it('rejects another seed, different dimensions, a handicap, unknown versions and invalid board dates', () => {
  const { replay } = win;
  for (const [override, error] of [
    [{ seed: daily.createDailyChallenge('2026-09-13').seed }, /seed/],
    [{ maxAreas: 48 }, /maxAreas/],
    [{ handicap: { playerId: 0, level: 2 } }, /fair dice/],
  ]) {
    const config = { ...replay.config, ...override };
    expectRejection({ ...replay, config }, 'wrong_board', error);
  }
  expectRejection({ ...replay, version: 99 }, 'wrong_board', /version/);
  expectRejection(replay, 'wrong_board', /valid YYYY-MM-DD/, '2026-13-45');
});

it('computes the score independently of metadata', () => {
  const metadata = { bots: ['cheater'], winner: 3, turnCount: 1, turns: 1, won: false };
  expect(verifyDailyReplay(BOARD, { ...win.replay, metadata })).toEqual(score(win));
});

it('bounds CPU before simulating a flood of actions, leaving room for long games', () => {
  expect(MAX_REPLAY_ACTIONS).toBe(3000);
  expect(MAX_REPLAY_ACTIONS).toBe(MAX_GAME_TURNS * 10);
  for (const { replay } of [win, slowWin, loss, elimination]) {
    expect(replay.actions.length).toBeLessThan(MAX_REPLAY_ACTIONS / 2);
  }
  const actions = Array(MAX_REPLAY_ACTIONS + 1).fill(pass);
  expectRejection({ ...win.replay, actions }, 'unverifiable', /too long/);
});

it('rejects malformed inputs and throwing getters without throwing', () => {
  for (const input of [null, undefined, 7, 'not a replay', []]) {
    expectRejection(input, 'unverifiable', /not an object/);
  }
  expectRejection({}, 'wrong_board', /version/);
  expectRejection({ version: 2, actions: [] }, 'unverifiable', /config/);
  expectRejection({ version: 2, config: {}, actions: 'nope' }, 'unverifiable', /action list/);
  expectRejection(
    {
      ...win.replay,
      get actions() {
        throw new Error('boom');
      },
    },
    'unverifiable',
    /boom/
  );
});

it.each([
  ['human seat', { aiAssignments: ['ai_default', 'ai_default', 'ai_default', 'ai_default'] }],
  ['opponent', { aiAssignments: [null, 'ai_conqueror', 'ai_default', 'ai_default'] }],
  ['difficulty', { difficulty: 'hard' }],
  ['luck', { luck: 2 }],
])('fails closed if the daily recipe changes the %s', (_field, changes) => {
  const recipe = daily.createDailyChallenge(BOARD);
  vi.spyOn(daily, 'createDailyChallenge').mockReturnValue({ ...recipe, ...changes });
  expectRejection(win.replay, 'unverifiable', /daily recipe changed/);
});
