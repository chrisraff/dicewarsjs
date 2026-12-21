import { unpackPolicy } from '../../src/ai/unpackPolicyWeights.js';

function encode(floats) {
  const bytes = Buffer.alloc(floats.length * 4);
  floats.forEach((value, i) => bytes.writeFloatLE(value, i * 4));
  return bytes.toString('base64');
}

const packed = {
  encodingVersion: 2,
  config: { maxAreas: 8, presentCol: 0 },
  layers: {
    nodeEncoder: [
      [2, 2, true],
      [1, 2, false],
    ],
    valueHead: [[1, 1, false]],
  },
  data: encode([1, 2, -0.5, 0.25, 10, -20, 3, 4, -5, 0.125, 1]),
};

it('decodes each row-major weight matrix then its biases in head order', () => {
  expect(unpackPolicy(packed)).toEqual({
    encodingVersion: 2,
    config: { maxAreas: 8, presentCol: 0 },
    layers: {
      nodeEncoder: [
        {
          w: [
            [1, 2],
            [-0.5, 0.25],
          ],
          b: [10, -20],
          relu: true,
        },
        { w: [[3, 4]], b: [-5], relu: false },
      ],
      valueHead: [{ w: [[0.125]], b: [1], relu: false }],
    },
  });
});

it('decodes identically through browser atob and Node Buffer', () => {
  const expected = unpackPolicy(packed);
  try {
    vi.stubGlobal('Buffer', undefined);
    expect(unpackPolicy(packed)).toEqual(expected);
  } finally {
    vi.unstubAllGlobals();
  }
});

it.each([
  [{ data: undefined }, /missing/],
  [{ layers: undefined }, /missing/],
  [{ config: undefined }, /missing .*config/],
  [{ data: 'not valid base64!!' }, /valid base64/],
  [{ data: 'AQID' }, /multiple of 4/],
  [{ data: encode([1]) }, /shape\/data mismatch/],
  [{ data: encode([NaN]) }, /non-finite/],
  [{ data: encode([Infinity]) }, /non-finite/],
])('rejects malformed policy fields %j', (overrides, message) => {
  expect(() => unpackPolicy({ ...packed, ...overrides })).toThrow(message);
});
