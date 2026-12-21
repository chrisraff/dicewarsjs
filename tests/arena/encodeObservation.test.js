import { winProbability } from '../../src/ai/diceOdds.js';
import { runMatch } from '../../src/arena/matchRunner.js';
import { adaptLegacyBot } from '../../src/arena/legacyBotAdapter.js';
import { ai_example } from '../../src/ai/ai_example.js';
import { ai_lookahead } from '../../src/ai/ai_lookahead.js';
import { getValidMoves, applyAction } from '../../src/engine/StateManager.js';
import { createGame } from '../../src/engine/GameRunner.js';
import {
  STOP,
  trajectoryFromReplay,
  serializeTrajectory,
  deserializeTrajectory,
} from '../../src/arena/trajectoryExport.js';
import {
  ENCODING_VERSION,
  NODE_FEATURES,
  PLAYER_FEATURES,
  BOARD_FEATURES,
  EDGE_FEATURES,
  assertPolicyEncodingCompatible,
  encodeStep,
  encodeObservationForInference,
  teacherSeatsOf,
} from '../../src/arena/encodeObservation.js';
import { BC_POLICY } from '../../src/ai/bcPolicyWeights.js';
import { BC_POLICY as PPO_POLICY } from '../../src/ai/ppoPolicyWeights.js';

const exampleBot = adaptLegacyBot(ai_example);

// The actor owns 1 and 3. Capturing 2 eliminates its owner and grows the actor's group.
// Slots 0 and 5 are absent. The board holds eleven dice on four territories.
const SYNTH_CTX = { maxAreas: 6, playerCount: 3, winner: 0, placements: [0, 1, 2] };
function syntheticStep() {
  const allAreas = [
    { id: 1, owner: 0, dice: 3, neighbors: [2, 3], isBorder: true },
    { id: 2, owner: 1, dice: 2, neighbors: [1], isBorder: true },
    { id: 3, owner: 0, dice: 1, neighbors: [1], isBorder: false },
    { id: 4, owner: 2, dice: 5, neighbors: [2], isBorder: true },
  ];
  const players = [
    [2, 4, 6],
    [1, 2, 0],
    [1, 5, 64],
  ].map(([territories, totalDice, reinforcements], id) => ({
    id,
    territories,
    totalDice,
    reinforcements,
    connectedTerritories: territories,
    eliminated: false,
    turnsUntilActs: id,
  }));
  const observation = {
    myPlayer: 0,
    turnNumber: 7,
    turnsTaken: 12,
    totalPlayers: 3,
    activePlayers: 3,
    gamePhase: 'mid',
    myAreas: allAreas.filter(a => a.owner === 0),
    allAreas,
    players,
  };
  return {
    playerId: 0,
    turnNumber: 7,
    observation,
    legalMoves: [{ from: 1, to: 2 }, STOP],
    chosenMove: { from: 1, to: 2 },
  };
}

it('preserves the v2 prefixes and the append-only v3 columns read by the trainers', () => {
  expect(ENCODING_VERSION).toBe(3);
  expect(NODE_FEATURES.join(' ')).toBe(
    'present diceNorm isMine isEnemy isBorder enemyNbrDiceMaxNorm enemyNbrFrac degreeNorm ownerTerrFrac ownerIncomeFrac ownerDiceFrac cutValueNorm myGainIfCapturedNorm'
  );
  expect(PLAYER_FEATURES.join(' ')).toBe(
    'isMe eliminated territoriesFrac diceFrac connectedFrac stockNorm turnsUntilActsNorm'
  );
  expect(BOARD_FEATURES.join(' ')).toBe(
    'myDiceShare activeFrac phaseEarly phaseMid phaseLate myStockNorm turnClockNorm'
  );
  expect(EDGE_FEATURES.join(' ')).toBe(
    'winProb atkNorm defNorm isStop tgtRetakeThreatNorm srcVacateThreatNorm tgtEnemyNbrFrac eliminatesDefender defIncomeDeltaNorm myIncomeDeltaNorm'
  );
});

it('checks declared and actual layer widths independently before inference', () => {
  const check = policy => assertPolicyEncodingCompatible(policy, 'test');
  for (const policy of [BC_POLICY, PPO_POLICY, { encodingVersion: 2 }]) check(policy);
  expect(() => check({ encodingVersion: 99 })).toThrow(/supported/);
  for (const bad of ['13', NaN, null]) {
    expect(() => check({ encodingVersion: 3, config: { nodeFeatures: bad } })).toThrow(
      /not a finite number/
    );
  }
  expect(() => check({ encodingVersion: 3, config: { nodeFeatures: 14 } })).toThrow(/exceeds/);

  // Each hidden layer emits a single value. Context adds two pooled inputs,
  // and the edge head adds context plus the source and target embeddings.
  const layer = n => [{ w: [new Array(n).fill(0)], b: [0] }];
  const layers = {
    nodeEncoder: layer(13),
    playerEncoder: layer(7),
    context: layer(2 + 7),
    edgeHead: layer(3 + 10),
  };
  check({ encodingVersion: 3, layers });
  for (const key of Object.keys(layers)) {
    const tooWide = layer(layers[key][0].w[0].length + 1);
    expect(() => check({ encodingVersion: 3, layers: { ...layers, [key]: tooWide } })).toThrow(
      /layers consume/
    );
  }
});

it('encodes exact node, seat, board, action and outcome features for a known board', () => {
  const step = syntheticStep();
  const enc = encodeStep(step, SYNTH_CTX);
  const empty = new Array(13).fill(0);
  const mine = [1 / 2, 1 / 2, 4 / 11, 1 / 4, 0];
  const enemy = [1 / 4, 1 / 4];
  expect(enc.nodes).toEqual([
    empty,
    [1, 3 / 8, 1, 0, 1, 2 / 8, 1 / 2, 2 / 8, ...mine],
    [1, 2 / 8, 0, 1, 1, 0, 0, 1 / 8, ...enemy, 2 / 11, 1 / 4, 1 / 4],
    [1, 1 / 8, 1, 0, 0, 0, 0, 1 / 8, ...mine],
    [1, 5 / 8, 0, 1, 1, 2 / 8, 1, 1 / 8, ...enemy, 5 / 11, 1 / 4, 0],
    empty,
  ]);
  expect(enc.players).toEqual([
    [1, 0, 1 / 2, 4 / 11, 1 / 2, 6 / 64, 0],
    [0, 0, 1 / 4, 2 / 11, 1 / 4, 0, 1 / 2],
    [0, 0, 1 / 4, 5 / 11, 1 / 4, 1, 1],
  ]);
  expect(enc.board).toEqual([4 / 11, 1, 0, 1, 0, 6 / 64, 12 / 500]);
  expect(enc.edgeIndex).toEqual([
    [1, 2],
    [0, 0],
  ]);
  expect(enc.edges).toEqual([
    [winProbability(3, 2), 3 / 8, 2 / 8, 0, 0, 0, 0, 1, 1 / 4, 1 / 4],
    [0, 0, 0, 1, 0, 0, 0, 0, 0, 0],
  ]);
  expect(enc.value).toEqual({ won: 1, placement: 1 });
  expect(enc.label).toBe(0);
  const pass = encodeStep(
    { ...step, chosenMove: STOP },
    { ...SYNTH_CTX, winner: 1, placements: [1, 0, 2] }
  );
  expect(pass.label).toBe(1);
  expect(pass.value).toEqual({ won: 0, placement: 0.5 });
});

it('uses active turn distances, completed turns and the actual defender count', () => {
  const step = syntheticStep();
  const obs = step.observation;
  obs.players[1].territories = 2;
  obs.players[2].eliminated = true;
  obs.activePlayers = 2;
  obs.turnsTaken = 600;
  const { players, board, edges } = encodeStep(step, SYNTH_CTX);
  expect(players.map(p => p[6])).toEqual([0, 1, 0]);
  expect(players[2][1]).toBe(1);
  expect(edges[0][7]).toBe(0);
  expect(board[6]).toBe(1);
});

it('rejects malformed or stale observations before writing a corrupt training label', () => {
  const check = (edit, message) => {
    const step = syntheticStep();
    edit(step.observation, step);
    expect(() => encodeStep(step, SYNTH_CTX)).toThrow(message);
  };
  for (const id of [-1, 6])
    check(obs => {
      obs.allAreas[0].id = id;
    }, /out of node range/);
  check(obs => {
    obs.allAreas[0].owner = 7;
  }, /owner 7/);
  check(obs => {
    delete obs.turnsTaken;
  }, /has no turnsTaken/);
  check(obs => {
    delete obs.activePlayers;
  }, /activePlayers/);
  check(obs => {
    delete obs.totalPlayers;
  }, /totalPlayers/);
  check(obs => {
    delete obs.players[0].turnsUntilActs;
  }, /turnsUntilActs/);
  check(obs => {
    obs.gamePhase = 'twilight';
  }, /unknown gamePhase/);
  check(obs => {
    obs.players.pop();
  }, /players but ctx.playerCount/);
  check((_, step) => {
    step.playerId = 99;
  }, /acting seat 99/);
  check((_, step) => {
    step.chosenMove = { from: 3, to: 4 };
  }, /not found in legalMoves/);
  check((_, step) => {
    step.legalMoves[0].to = 9;
  }, /area absent/);
});

it('uses the same attack consequences in training and inference, including an isolated target', () => {
  const step = syntheticStep();
  step.observation.allAreas = [
    { id: 1, owner: 0, dice: 4, neighbors: [2, 3], isBorder: true },
    { id: 2, owner: 1, dice: 2, neighbors: [1, 4], isBorder: true },
    { id: 3, owner: 2, dice: 5, neighbors: [1], isBorder: true },
    { id: 4, owner: 1, dice: 6, neighbors: [2], isBorder: true },
  ];
  step.observation.myAreas = [step.observation.allAreas[0]];
  step.legalMoves = [{ from: 1, to: 2 }, { from: 1, to: 3 }, STOP];
  const train = encodeStep(step, SYNTH_CTX);
  const { nodes, players, board, edges, edgeIndex, moves } = encodeObservationForInference(
    step.observation,
    SYNTH_CTX
  );
  expect({ nodes, players, board, edges, edgeIndex }).toEqual({
    nodes: train.nodes,
    players: train.players,
    board: train.board,
    edges: train.edges,
    edgeIndex: train.edgeIndex,
  });
  expect(moves).toEqual([{ from: 1, to: 2 }, { from: 1, to: 3 }, null]);
  // Retake at 2 from 4, threat to the vacated source from 3, all other neighbors hostile.
  expect(edges[0].slice(1, 7)).toEqual([4 / 8, 2 / 8, 0, 6 / 8, 5 / 8, 1]);
  expect(nodes[1].slice(5, 8)).toEqual([5 / 8, 1, 2 / 8]);
  // The only neighbor of 3 is the attacker.
  expect(edges[1][4]).toBe(0);
  expect(edges[1][6]).toBe(0);
});

describe('teacherSeatsOf', () => {
  it('matches seats by base bot name, stripping the #n duplicate-seat suffix', () => {
    const record = {
      metadata: { bots: ['Lookahead#1', 'Strategist', 'Lookahead#2', 'Defensive'] },
    };
    expect(teacherSeatsOf(record, 'Lookahead')).toEqual([0, 2]);
    expect(teacherSeatsOf(record, 'Strategist')).toEqual([1]);
    expect(teacherSeatsOf(record, 'Expectimax')).toEqual([]);
  });
});

it('reconstructs the legal mask, label and placement at every decision in a seven-seat game', () => {
  const bots = Array.from({ length: 6 }, (_, i) => ({ name: `Basic#${i + 1}`, fn: exampleBot }));
  bots.push({ name: 'Lookahead', fn: adaptLegacyBot(ai_lookahead) });
  const result = runMatch({ bots, seed: 42, recordHistory: false, recordTrajectory: true });
  const record = deserializeTrajectory(serializeTrajectory(result.trajectory));
  const { maxAreas, playerCount } = record.config;
  const { winner, placements } = record.metadata;
  const [teacher] = teacherSeatsOf(record, 'Lookahead');
  const steps = trajectoryFromReplay(record);
  expect(steps.some(step => step.playerId === teacher)).toBe(true);

  let state = createGame(record.config);
  for (const [i, step] of steps.entries()) {
    const action = record.actions[i];
    const enc = encodeStep(step, { maxAreas, playerCount, winner, placements });
    const { moves, ...live } = encodeObservationForInference(step.observation, { maxAreas });
    expect(enc).toMatchObject(live);
    expect(moves.at(-1)).toBeNull();
    const legal = getValidMoves(state).map(({ from, to }) => [from, to]);
    expect(enc.edgeIndex).toEqual([...legal, [0, 0]]);
    expect(enc.edges.map(row => row[3])).toEqual([...legal.map(() => 0), 1]);
    expect(enc.mask).toEqual(new Array(legal.length + 1).fill(1));
    expect(enc.edgeIndex[enc.label]).toEqual(
      action.type === 'END_TURN' ? [0, 0] : [action.from, action.to]
    );
    expect(enc.nodes).toHaveLength(maxAreas);
    expect(enc.players).toHaveLength(playerCount);
    expect(enc.value.placement).toBeCloseTo(
      (playerCount - result.botStats[step.playerId].placement) / (playerCount - 1)
    );
    state = applyAction(state, action);
    if (action.type === 'ATTACK') {
      expect(step.outcome).toEqual({ won: state.history.at(-1).result.success });
    }
  }
  expect(state.areas).toEqual(result.finalState.areas);
});
