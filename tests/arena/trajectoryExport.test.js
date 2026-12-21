import { readFileSync } from 'node:fs';
import { runMatch } from '../../src/arena/matchRunner.js';
import { BUILT_IN_BOTS } from '../../src/arena/builtInBots.js';
import { replayToState, REPLAY_VERSION } from '../../src/arena/replayFormat.js';
import {
  OBSERVATION_SCHEMA_VERSION,
  STOP,
  buildStep,
  isStopMove,
  trajectoryFromReplay,
  serializeTrajectory,
  deserializeTrajectory,
} from '../../src/arena/trajectoryExport.js';

const roundTrip = record => deserializeTrajectory(serializeTrajectory(record));
const corpus = readFileSync(
  new URL('../fixtures/trajectories/sample.jsonl', import.meta.url),
  'utf8'
)
  .trim()
  .split('\n');

it('rebuilds every live decision and its outcome from actions alone, including the final attack', () => {
  const bots = ['ai_strategist', 'ai_expectimax', 'ai_defensive'].map(id =>
    BUILT_IN_BOTS.find(b => b.id === id)
  );
  const live = [];
  const result = runMatch({
    bots,
    seed: 12345,
    recordHistory: false,
    recordTrajectory: true,
    onStep: step => live.push(step),
  });
  const { trajectory, finalState, winner, turnCount, placements } = result;
  expect(finalState.history).toEqual([]);
  expect(trajectory).toMatchObject({
    version: REPLAY_VERSION,
    observationSchemaVersion: OBSERVATION_SCHEMA_VERSION,
    config: { handicap: null },
    metadata: { bots: bots.map(b => b.name), winner, turnCount, placements },
  });
  const line = serializeTrajectory(trajectory);
  expect(line).not.toContain('\n');
  const parsed = deserializeTrajectory(line);
  expect(parsed).toEqual(trajectory);
  expect(live).toHaveLength(parsed.actions.length);
  expect(trajectoryFromReplay(parsed)).toEqual(live);
  const cached = buildStep(
    replayToState(parsed, 0),
    parsed.actions[0],
    replayToState(parsed, 1),
    live[0]
  );
  expect(cached).toEqual(live[0]);
  expect(cached.legalMoves).toBe(live[0].legalMoves);
  expect(replayToState(parsed, parsed.actions.length).areas).toEqual(finalState.areas);
  expect(live.some(s => s.chosenMove === STOP)).toBe(true);
  expect(live.at(-1).outcome).toEqual({ won: true });
  expect(live.at(-1).playerId).toBe(winner);
  for (const [i, action] of parsed.actions.entries()) {
    const step = live[i];
    expect(step.observation.myPlayer).toBe(step.playerId);
    expect(step.observation).not.toHaveProperty('random');
    expect(step.legalMoves.at(-1)).toBe(STOP);
    if (isStopMove(action)) {
      expect(step.chosenMove).toBe(STOP);
      expect(step.outcome).toBeNull();
    } else {
      expect(step.chosenMove).toEqual({ from: action.from, to: action.to });
      expect(step.legalMoves).toContainEqual(expect.objectContaining(step.chosenMove));
    }
  }
});

it('replays the checked-in pre-handicap training corpus', () => {
  expect(corpus).toHaveLength(3);
  for (const line of corpus) {
    const record = deserializeTrajectory(line);
    expect(record.version).toBe(1);
    const final = replayToState(record, record.actions.length);
    expect(final.winner).toBe(record.metadata.winner);
    expect(trajectoryFromReplay(record)).toHaveLength(record.actions.length);
  }
});

it('records one STOP per forced end, ranks a draw, and can stream without recording', () => {
  const bots = [
    { name: 'bad', fn: () => ({ from: -1, to: -1 }) },
    {
      name: 'throws',
      fn: () => {
        throw new Error('broken');
      },
    },
  ];
  const steps = [];
  const opts = { bots, seed: 999, maxTurns: 4 };
  const result = runMatch({ ...opts, onStep: s => steps.push(s) });
  expect(result.trajectory).toBeUndefined();
  expect(steps.map(s => s.chosenMove)).toEqual([STOP, STOP, STOP, STOP]);
  const { trajectory } = runMatch({ ...opts, recordTrajectory: true });
  expect(trajectoryFromReplay(roundTrip(trajectory))).toEqual(steps);
  expect(trajectory.metadata.winner).toBeNull();
  expect([...trajectory.metadata.placements].sort()).toEqual([0, 1]);
});

it('identifies malformed records, incompatible schemas and corrupt terminal labels', () => {
  const sample = deserializeTrajectory(corpus[0]);
  const { config, metadata } = sample;
  expect(() => deserializeTrajectory('{')).toThrow(/malformed JSON/);
  expect(() => deserializeTrajectory('null')).toThrow(/not an object/);
  for (const [patch, reason] of [
    [{ version: 999 }, /replay version/],
    [{ observationSchemaVersion: 999 }, /observation schema/],
    [{ metadata: null }, /missing required fields/],
    [{ actions: [STOP, null] }, /action 1 has invalid type/],
    [{ actions: [{ type: 'ATTACK', from: -1, to: 1 }] }, /action 0 has invalid from/],
    [{ actions: [{ type: 'ATTACK', from: 1 }] }, /action 0 has invalid from/],
  ]) {
    expect(() => roundTrip({ ...sample, ...patch })).toThrow(reason);
  }
  const invalid = [
    ['seed', '1'],
    ['playerCount', 1],
    ['playerCount', 2.5],
    ['handicap', { playerId: 0, level: 1 }],
    ['mapWidth', 0],
    ['mapHeight', null],
    ['maxAreas', -1],
    ['maxAreas', 10.5],
    ['dicePerArea', 0],
  ];
  for (const [key, value] of invalid) {
    expect(() => roundTrip({ ...sample, config: { ...config, [key]: value } })).toThrow(
      new RegExp(key)
    );
  }
  for (const placements of [null, [0, 1], [0, 1, 1], [0, 1, 3], [0, -1, 2]]) {
    expect(() => roundTrip({ ...sample, metadata: { ...metadata, placements } })).toThrow(
      /placements/
    );
  }
  expect(() => roundTrip({ ...sample, metadata: { ...metadata, winner: 3 } })).toThrow(/winner/);
  const badMove = roundTrip({ ...sample, actions: [STOP, { type: 'ATTACK', from: 99, to: 1 }] });
  expect(() => trajectoryFromReplay(badMove)).toThrow(/action 1.*99/);
});
