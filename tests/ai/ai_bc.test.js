import { createGame, getValidMoves, runAI } from '../../src/engine/index.js';
import { MAP_SIZE_PRESETS } from '../../src/utils/config.js';
import { getAIImplementation } from '../../src/ai/aiConfig.js';
import { ai_bc, makeBC } from '../../src/ai/ai_bc.js';
import { BC_POLICY } from '../../src/ai/bcPolicyWeights.js';
import { BC_POLICY as ppo } from '../../src/ai/ppoPolicyWeights.js';
import { BC_POLICY as conqueror } from '../../src/ai/conquerorPolicyWeights.js';
import { BC_POLICY as blitz } from '../../src/ai/blitzPolicyWeights.js';
import { BC_POLICY as survivor } from '../../src/ai/survivorPolicyWeights.js';
import { createBotState } from '../../src/arena/botState.js';
import { BUILT_IN_BOTS } from '../../src/arena/builtInBots.js';
import {
  BOARD_FEATURES,
  EDGE_FEATURES,
  NODE_FEATURES,
  PLAYER_FEATURES,
  encodeObservationForInference,
} from '../../src/arena/encodeObservation.js';

const asBot = state => createBotState(state, state.turnOrder[state.currentPlayerIndex]);
const state = createGame({ seed: 1 });
const botState = asBot(state);
const attack = ({ from, to }) => ({ from, to });
const legal = getValidMoves(state).map(attack);

it('encodes all legal attacks with the live feature widths and a final STOP edge', () => {
  const enc = encodeObservationForInference(botState, { maxAreas: BC_POLICY.config.maxAreas });
  expect(enc.nodes).toHaveLength(BC_POLICY.config.maxAreas);
  expect(enc.nodes[0]).toHaveLength(NODE_FEATURES.length);
  expect(enc.players).toHaveLength(botState.players.length);
  expect(enc.players[0]).toHaveLength(PLAYER_FEATURES.length);
  expect(enc.board).toHaveLength(BOARD_FEATURES.length);
  expect(enc.edges[0]).toHaveLength(EDGE_FEATURES.length);
  expect(enc.edges).toHaveLength(legal.length + 1);
  expect(enc.edgeIndex).toHaveLength(enc.edges.length);
  expect(enc.moves).toHaveLength(enc.edges.length);
  expect(enc.moves.slice(0, -1)).toEqual(expect.arrayContaining(legal));

  const stop = new Array(EDGE_FEATURES.length).fill(0);
  stop[3] = 1;
  expect(enc.moves.at(-1)).toBeNull();
  expect(enc.edges.at(-1)).toEqual(stop);
  expect(enc.edgeIndex.at(-1)).toEqual([0, 0]);
});

it('plays the intended checkpoint through the raw arena and adapted game paths', async () => {
  // These boards distinguish every pair of shipped checkpoints. The numerical
  // references for the weights themselves live in bcForward and ppoForward.
  const boards = [1, 3, 4, 7, 8].map(seed => createGame({ seed }));
  const policies = {
    ai_bc: BC_POLICY,
    ai_ppo: ppo,
    ai_conqueror: conqueror,
    ai_blitz: blitz,
    ai_survivor: survivor,
  };
  const signatures = new Set();
  for (const [id, policy] of Object.entries(policies)) {
    const entry = BUILT_IN_BOTS.find(b => b.id === id);
    const reference = makeBC({ policy });
    const inGame = entry.persona && (await getAIImplementation(id));
    if (entry.persona) expect(inGame.__modernBot).toBe(true);

    const moves = boards.map(board => {
      const view = asBot(board);
      const expected = reference(view);
      expect(entry.fn(view)).toEqual(expected);
      if (entry.persona) expect(runAI(board, inGame)).toEqual(expected);
      if (expected) expect(getValidMoves(board).map(attack)).toContainEqual(expected);
      return expected;
    });
    signatures.add(JSON.stringify(moves));
  }
  expect(signatures.size).toBe(Object.keys(policies).length);
});

it.each(['ai_conqueror', 'ai_blitz', 'ai_survivor'])(
  '%s can attack beyond the training board on Large maps',
  async id => {
    const large = createGame({ seed: 3, ...MAP_SIZE_PRESETS.large });
    expect(runAI(large, await getAIImplementation(id))).toEqual({ from: 47, to: 7 });
  }
);

it('chooses STOP on a board with no legal attacks', () => {
  const empty = createGame({ seed: 1, dicePerArea: 1 });
  expect(getValidMoves(empty)).toEqual([]);
  expect(ai_bc(asBot(empty))).toBeNull();
});

it.each([1e9, -1e9])('subtracts stopBias %i and reports the decision once', stopBias => {
  const onDecision = vi.fn();
  const move = makeBC({ stopBias, onDecision })(botState);
  if (stopBias > 0) expect(legal).toContainEqual(move);
  else expect(move).toBeNull();
  expect(onDecision).toHaveBeenCalledTimes(1);
  expect(onDecision).toHaveBeenCalledWith(stopBias < 0);
});

it('rejects unsupported encodings and wider-than-live candidate policies', () => {
  const skewed = { ...BC_POLICY, encodingVersion: 99 };
  expect(() => makeBC({ policy: skewed })).toThrow(/encodingVersion/);
  const wide = {
    ...BC_POLICY,
    config: { ...BC_POLICY.config, edgeFeatures: EDGE_FEATURES.length + 1 },
  };
  expect(() => makeBC({ policy: wide })).toThrow(/exceeds the live encoder width/);
});
