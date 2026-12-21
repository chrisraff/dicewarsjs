import { argmax, forward } from '../../src/ai/bcForward.js';
import { BC_POLICY } from '../../src/ai/bcPolicyWeights.js';
import {
  BOARD_FEATURES,
  EDGE_FEATURES,
  NODE_FEATURES,
  PLAYER_FEATURES,
} from '../../src/arena/encodeObservation.js';
import fixture from '../fixtures/bc/forwardCases.json';

function expectClose(actual, reference) {
  expect(actual).toHaveLength(reference.length);
  // PyTorch computes in float32, JS in doubles.
  const maxError = Math.max(...actual.map((x, i) => Math.abs(x - reference[i])));
  expect(maxError).toBeLessThan(2e-3);
}

it('matches PyTorch logits, action and value for each BC export case', () => {
  expect(fixture.cases.length).toBeGreaterThan(0);
  for (const sample of fixture.cases) {
    const { logits, value } = forward(BC_POLICY, sample);
    expectClose(logits, sample.logits);
    expectClose(value, sample.value);
    expect(argmax(logits)).toBe(argmax(sample.logits));
  }
});

it('ignores appended v3 columns bit-for-bit when evaluating a v2 policy', () => {
  const pad = (row, features) => [...row, ...Array(features.length - row.length).fill(0.7)];
  for (const sample of fixture.cases) {
    const padded = {
      nodes: sample.nodes.map(row => pad(row, NODE_FEATURES)),
      players: sample.players.map(row => pad(row, PLAYER_FEATURES)),
      board: pad(sample.board, BOARD_FEATURES),
      edges: sample.edges.map(row => pad(row, EDGE_FEATURES)),
      edgeIndex: sample.edgeIndex,
    };
    expect(forward(BC_POLICY, padded)).toEqual(forward(BC_POLICY, sample));
  }
});

it('rejects a short observation before non-finite logits reach argmax', () => {
  const sample = fixture.cases[0];
  const nodes = sample.nodes.map(row => row.slice(0, 1));
  expect(() => forward(BC_POLICY, { ...sample, nodes })).toThrow(/non-finite logit/);
});

it('also rejects a corrupted value head when edge logits remain valid', () => {
  const { layers } = BC_POLICY;
  const valueHead = layers.valueHead.map(layer => ({ ...layer, b: layer.b.map(() => NaN) }));
  const policy = { ...BC_POLICY, layers: { ...layers, valueHead } };
  expect(() => forward(policy, fixture.cases[0])).toThrow(/non-finite value-head/);
});
