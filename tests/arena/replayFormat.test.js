import { readFileSync } from 'node:fs';
import { createGame, simulateGame, replayGame } from '../../src/engine/index.js';
import { ai_default } from '../../src/ai/ai_default.js';
import {
  createReplay,
  createReplayFromState,
  createReplayFromActions,
  serializeReplay,
  deserializeReplay,
  replayToState,
  getReplayLength,
  SUPPORTED_REPLAY_VERSIONS,
} from '../../src/arena/replayFormat.js';

const roundTrip = replay => deserializeReplay(serializeReplay(replay));
const bots = ['Red', '青 🎲', 'José'];

it.each([null, { playerId: 1, level: 2 }])(
  'reconstructs exact rolls, prefixes and the final board with handicap %j',
  handicap => {
    const { finalState, history, winner, turnCount } = simulateGame({
      config: { seed: 99, dicePerArea: 5, playerCount: 3, handicap },
      aiAssignments: bots.map(() => ai_default),
    });
    const { config } = finalState;
    const replay = createReplayFromState(finalState, { bots, turnCount });
    const recorded = createReplay({ finalState, config, winner, turnCount }, bots);
    expect(recorded.actions).toEqual(replay.actions);
    expect(recorded.config).toEqual(replay.config);
    expect(replay).toMatchObject({
      version: 2,
      metadata: { bots, turnCount, winner, timestamp: expect.any(String) },
    });
    expect(replay.config).toEqual({
      seed: 99,
      playerCount: 3,
      mapWidth: 28,
      mapHeight: 32,
      maxAreas: 32,
      dicePerArea: 5,
      handicap,
    });
    expect(getReplayLength(replay)).toBe(history.length);
    expect(replay.actions).toContainEqual({ type: 'END_TURN' });
    expect(replay.actions.find(a => a.type === 'ATTACK')).toEqual({
      type: 'ATTACK',
      from: expect.any(Number),
      to: expect.any(Number),
    });
    const decoded = roundTrip(replay);
    expect(decoded).toEqual(replay);
    const start = createGame(config);
    expect(replayToState(decoded, 0)).toEqual(start);
    expect(replayToState(decoded, 12)).toEqual(replayGame(start, history.slice(0, 12)));
    expect(replayToState(decoded, history.length)).toEqual(finalState);
  }
);

it('uses the match seed and seat count, skipping private config and history flags', () => {
  const finalState = createGame({ seed: 1, playerCount: 3, recordHistory: false });
  const config = { seed: 7, playerCount: 2, extra: true };
  const replay = createReplay({ finalState, config }, ['a', 'b']);
  expect(replay.config).toMatchObject({ seed: 7, playerCount: 2, handicap: null });
  expect(replay.config).not.toHaveProperty('extra');
  expect(replay.config).not.toHaveProperty('recordHistory');
  expect(() => createReplay({ config }, bots)).toThrow(/finalState/);
});

it('plays a pre-handicap leaderboard recording through its final capture', () => {
  const file = new URL('../fixtures/replays/leaderboard-replay-v1.json', import.meta.url);
  const replay = roundTrip(JSON.parse(readFileSync(file, 'utf8')));
  expect(SUPPORTED_REPLAY_VERSIONS).toEqual([1, 2]);
  expect(replay.version).toBe(1);
  expect(replay.config.handicap).toBeUndefined();
  const final = replayToState(replay, replay.actions.length);
  expect(final.config.handicap).toBeNull();
  expect(final.winner).toBe(replay.metadata.winner);
  expect(final.phase).toBe('gameOver');
  expect(final.areas.every(a => !a.size || a.owner === final.winner)).toBe(true);
});

it('identifies transport, shape, version and playback errors separately', () => {
  expect(() => deserializeReplay('!!!')).toThrow(/could not decode/);
  expect(() => deserializeReplay(btoa('{'))).toThrow(/malformed JSON/);
  expect(() => roundTrip(null)).toThrow(/not an object/);
  expect(() => roundTrip({ version: 2 })).toThrow(/missing required fields/);
  expect(() => roundTrip({ version: 3 })).toThrow(/Unsupported replay version: 3/);
  expect(() => roundTrip({ version: '2' })).toThrow(/Unsupported replay version: "2"/);
  const replay = createReplayFromActions(
    [{ type: 'ATTACK', from: 0, to: 1 }],
    createGame({ seed: 1 }).config
  );
  expect(() => replayToState(replay, 1)).toThrow(/action 1: Invalid attacking/);
});
