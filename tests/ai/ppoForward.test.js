import { resolve } from 'node:path';
import { loadExportedPolicy } from '../../scripts/lib/load-bc-policy.mjs';

// The shipped weights and reference fixtures must both be present. The loader
// checks every logit and the exact Python argmax before returning.
it.each([
  ['ppo', 2],
  ['survivor', 2],
  ['conqueror', 3],
  ['blitz', 3],
])('%s reproduces its PyTorch export', async (name, version) => {
  const { policy, parity } = await loadExportedPolicy({
    weightsPath: resolve(`src/ai/${name}PolicyWeights.js`),
    fixturePath: resolve(`tests/fixtures/bc/${name}ForwardCases.json`),
    label: name,
  });
  expect(policy.encodingVersion).toBe(version);
  expect(parity).toBeLessThan(1e-3);
});
