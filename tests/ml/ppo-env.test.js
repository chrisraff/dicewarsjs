import { runMatch } from '../../src/arena/matchRunner.js';
import { makeLeague } from '../../scripts/lib/ppo-league.mjs';
import { makeLearnerBot } from '../../scripts/lib/ppo-env.mjs';
import { bcPlayers, episode, mimicBC, stop } from './ppo-env-fixture.js';

vi.setConfig({ testTimeout: 30_000 });
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

describe('BC learner and the arena agree from every kind of seat', () => {
  const options = { seed: 12345, maxTurns: 60 };
  let expected;
  beforeAll(() => {
    expected = runMatch({ ...options, bots: bcPlayers, recordHistory: false });
  });
  it.each([0, 3, 6])('seat %i preserves the board, rank, RNG and reward', learnerSeat => {
    const ep = episode({ ...options, learnerSeat, chooseAction: mimicBC });
    expect(ep.turnCount).toBe(expected.turnCount);
    expect(ep.winner).toBe(expected.winner);
    expect(ep.placements).toEqual(expected.placements);
    expect(ep.finalState).toEqual(expected.finalState);
    expect(ep.won).toBe(Number(expected.winner === learnerSeat));
    expect(ep.placement).toBe(1 - expected.placements.indexOf(learnerSeat) / 6);
    expect(ep.botStats[learnerSeat].name).toBe('ppo-learner');
  });
});

it('reaches the turn limit with a surviving learner', () => {
  const ep = episode({ chooseAction: mimicBC, maxTurns: 3, terminateOnElimination: true });
  expect(ep).toMatchObject({
    turnCount: 3,
    eliminated: false,
    truncated: true,
    winner: null,
    won: 0,
  });
});

it('books a loss before the first learner decision without making a move', () => {
  const chooseAction = vi.fn(stop);
  const ep = episode({
    seed: 35,
    learnerSeat: 0,
    opponents: makeLeague({
      baselineCsv: 'ai_lookahead,ai_strategist,ai_expectimax,ai_bc,ai_defensive',
      count: 6,
      learnerSeat: 0,
    }).draw(35).opponents,
    chooseAction,
    terminateOnElimination: true,
  });
  expect(chooseAction).not.toHaveBeenCalled();
  expect(ep).toMatchObject({ eliminated: true, won: 0, truncated: false });
  expect(ep.seatBeat).toEqual([null, 0, 0, 0, 0, 0, 0]);
});

// The complete game's placement order is an independent check on early losses,
// including simultaneous eliminations on either side of the learner's seat.
it.each([
  [2, 777, 'ordinary loss'],
  [0, 23, 'co-elimination'],
  [3, 37, 'co-elimination'],
  [1, 20, 'co-elimination'],
  [0, 60, 'runner-up'],
])(
  'seat %i, seed %i (%s) stops at the exact elimination turn',
  async (learnerSeat, seed, scenario) => {
    let deathTurn,
      losses,
      priorLosses = 0;
    const config = { seed, learnerSeat };
    const full = episode({
      ...config,
      onTurn(turn, state) {
        if (deathTurn !== undefined) return;
        const total = state.players.filter(p => p.eliminated).length;
        if (state.players[learnerSeat].eliminated) {
          deathTurn = turn;
          losses = total - priorLosses;
        }
        priorLosses = total;
      },
    });
    await tick();
    const early = episode({ ...config, terminateOnElimination: true });
    const rank = full.placements.indexOf(learnerSeat);
    const beaten = Array.from({ length: 7 }, (_, seat) =>
      seat === learnerSeat ? null : Number(full.placements.indexOf(seat) > rank)
    );
    expect(full.botStats[learnerSeat].turns).toBeGreaterThan(0);
    expect(full.winner).not.toBe(learnerSeat);
    expect(full.truncated).toBe(full.winner === null);
    expect(full.seatBeat).toEqual(beaten);
    expect(early).toMatchObject({
      eliminated: true,
      won: 0,
      truncated: false,
      turnCount: deathTurn,
      placements: null,
      botStats: null,
      seatBeat: beaten,
      placement: 1 - rank / 6,
    });
    expect(early.finalState.players[learnerSeat].eliminated).toBe(true);
    if (scenario === 'co-elimination') expect(losses).toBeGreaterThan(1);
    if (scenario === 'ordinary loss') {
      expect(full.winner).not.toBeNull();
      expect(early.turnCount).toBeLessThan(full.turnCount);
      expect(early.winner).toBeNull();
    }
    if (scenario === 'runner-up') {
      expect(full.winner).not.toBeNull();
      expect(early.winner).toBe(full.winner);
      expect(rank).toBe(1);
    }
  }
);

it('propagates an onTurn disconnect while treating a throwing decision as a forfeit', () => {
  const seats = [];
  const chooseAction = vi.fn(() => {
    throw new Error('lost decision');
  });
  const options = { terminateOnElimination: true, chooseAction };
  const ep = episode({ ...options, onTurn: (_turn, _state, seat) => seats.push(seat) });
  expect(chooseAction).toHaveBeenCalled();
  expect(seats).toContain(2);
  expect(seats.every(id => Number.isInteger(id) && id >= 0 && id < 7)).toBe(true);
  expect(ep).toMatchObject({ eliminated: true, won: 0 });
  expect(() =>
    episode({
      ...options,
      onTurn(turn) {
        if (turn === 3) throw new Error('disconnect');
      },
    })
  ).toThrow('disconnect');
});

it('passes observations to the callback before the learner chooses a move', () => {
  const onObservation = vi.fn();
  const chooseAction = vi.fn(stop);
  episode({ maxTurns: 10, onObservation, chooseAction });
  expect(onObservation).toHaveBeenCalledBefore(chooseAction);
  expect(onObservation.mock.calls).toEqual(chooseAction.mock.calls);
});

it('disambiguates duplicate opponent names without mutating the roster', () => {
  const bot = Object.freeze(bcPlayers[0]);
  const ep = episode({ opponents: [bot, bot], learnerSeat: 1, maxTurns: 1 });
  expect(ep.botStats.map(b => b.name)).toEqual(['bc0', 'ppo-learner', 'bc0#2']);
});

it('rejects invalid learner options', () => {
  for (const maxAreas of [0, 2.5]) {
    expect(() => makeLearnerBot({ maxAreas, chooseAction: stop })).toThrow(/positive integer/);
  }
  expect(() => makeLearnerBot({ maxAreas: 8, chooseAction: 'nope' })).toThrow(/must be a function/);
  expect(() => episode({ maxAreas: 8 })).toThrow(/max-areas.*default map/);
  expect(() => episode({ seed: undefined })).toThrow(/seed must be a finite number/);
  expect(() => episode({ opponents: [] })).toThrow(/non-empty array/);
  expect(() => episode({ opponents: [{}], learnerSeat: 0 })).toThrow(/missing a fn/);
  expect(() => episode({ learnerSeat: 7 })).toThrow(/learnerSeat 7 out of range/);
});
