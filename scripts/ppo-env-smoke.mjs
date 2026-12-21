// The unshaped learner always passes. The server stops after three episodes.
import assert from 'node:assert/strict';
import { runServer, smoke } from './lib/ppo-smoke.mjs';

await smoke('SMOKE', async () => {
  let observations = 0;
  let terminals = 0;
  await runServer({
    episodes: 3,
    args: ['--seed-base=100'],
    onFrame(frame) {
      if (!frame.terminal) {
        observations++;
        return frame.numEdges - 1;
      }
      terminals++;
      assert(frame.won === 0 || frame.won === 1);
      assert(frame.placement >= 0 && frame.placement <= 1);
      console.log(
        `[client] episode ${terminals} done: winner=${frame.winner} won=${frame.won} ` +
          `placement=${frame.placement.toFixed(3)} obs_so_far=${observations}`
      );
    },
  });
  assert.equal(terminals, 3);
  assert(observations > 0, 'no observation frames received');
  return `${observations} observations, ${terminals} episodes`;
});
