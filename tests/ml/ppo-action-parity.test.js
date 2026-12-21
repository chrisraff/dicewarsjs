import { getValidMoves } from '../../src/engine/StateManager.js';
import { createBotState } from '../../src/arena/botState.js';
import {
  encodeObservationForInference,
  SUPPORTED_ENCODING_VERSIONS,
} from '../../src/arena/encodeObservation.js';
import { BC_POLICY } from '../../src/ai/bcPolicyWeights.js';
import { ai_bc } from '../../src/ai/ai_bc.js';
import { decodeAction } from '../../scripts/lib/ppo-env.mjs';
import { mimicBC, observation } from './ppo-env-fixture.js';

const STOP_EDGE_ROW = [0, 0, 0, 1, 0, 0, 0, 0, 0, 0];
const { state, botState, encoded, maxAreas } = observation(4);

it('decodes every legal attack in engine order, followed by one STOP', () => {
  const legal = getValidMoves(state);
  expect(legal.length).toBeGreaterThanOrEqual(4);
  expect(encoded.moves).toHaveLength(legal.length + 1);
  expect(encoded.edges).toHaveLength(encoded.moves.length);
  expect(encoded.edgeIndex).toEqual([...legal.map(m => [m.from, m.to]), [0, 0]]);
  legal.forEach(({ from, to }, i) => {
    expect(decodeAction(encoded, i)).toEqual({ from, to });
    expect(encoded.edges[i][3]).toBe(0);
  });
  expect(decodeAction(encoded, legal.length)).toBeNull();
  expect(encoded.edges.at(-1)).toEqual(STOP_EDGE_ROW);
});

it('preserves the live area and neighbor order from the board', () => {
  const live = id => id > 0 && state.areas[id]?.size > 0;
  expect(botState.allAreas.map(a => a.id)).toEqual(state.areas.map(a => a.id).filter(live));
  for (const { id, neighbors } of botState.allAreas) {
    expect(neighbors).toEqual(state.areas[id].neighborAreaIds.filter(live));
  }
});

it('rejects an out-of-range action or an encoder missing its final STOP', () => {
  for (const index of [-1, encoded.moves.length, 1.5]) {
    expect(() => decodeAction(encoded, index)).toThrow(/out of range/);
  }
  expect(() => decodeAction({ moves: encoded.moves.slice(0, -1) }, 0)).toThrow(
    /trailing edge is not STOP/
  );
});

it('offers just STOP when every owned area has a single die', () => {
  const areas = state.areas.map(a => (a.owner === botState.myPlayer ? { ...a, dice: 1 } : a));
  const passive = createBotState({ ...state, areas }, botState.myPlayer);
  const enc = encodeObservationForInference(passive, { maxAreas });
  expect(enc.moves).toEqual([null]);
  expect(enc.edgeIndex).toEqual([[0, 0]]);
  expect(enc.edges).toEqual([STOP_EDGE_ROW]);
  expect(decodeAction(enc, 0)).toBeNull();
  expect(() => decodeAction(enc, 1)).toThrow(/out of range/);
});

it('keeps the tensor row for an eliminated player without targeting it', () => {
  const me = botState.myPlayer;
  const dead = (me + 1) % state.players.length;
  const players = state.players.map(p =>
    p.id === dead ? { ...p, eliminated: true, territoryCount: 0, diceCount: 0 } : p
  );
  const areas = state.areas.map(a => (a.owner === dead ? { ...a, owner: me } : a));
  const view = createBotState({ ...state, areas, players }, me);
  const enc = encodeObservationForInference(view, { maxAreas });
  expect(enc.players).toHaveLength(players.length);
  expect(enc.players[dead][1]).toBe(1);
  expect(enc.players[me][0]).toBe(1);
  expect(enc.moves.slice(0, -1).map(move => areas[move.to].owner)).not.toContain(dead);
});

it('decodes the same policy move as the deployed BC bot', () => {
  expect(SUPPORTED_ENCODING_VERSIONS).toContain(BC_POLICY.encodingVersion);
  expect(decodeAction(encoded, mimicBC(encoded))).toEqual(ai_bc(botState));
});
