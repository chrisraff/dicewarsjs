// Choose the first legal edge so territory changes exercise the dense reward.
import assert from 'node:assert/strict';
import { parseObsFrame } from './lib/obs-frame.mjs';
import { runServer, smoke } from './lib/ppo-smoke.mjs';

await smoke('SHAPED SMOKE', async () => {
  let observations = 0;
  let terminals = 0;
  let sawDelta = false;
  let first = true;
  await runServer({
    args: ['--seed-base=100', '--reward-shaping=1'],
    shaped: true,
    timeout: 15000,
    onFrame(frame, socket, bytes) {
      const { deltaTerritory, elimsByLearner } = frame;
      if (!observations) assert.throws(() => parseObsFrame(bytes), /bytes ≠ expected/);
      assert(Number.isFinite(deltaTerritory));
      assert(elimsByLearner >= 0);
      if (deltaTerritory !== 0) sawDelta = true;
      if (!frame.terminal) {
        observations++;
        if (first)
          assert.equal(deltaTerritory, 0, 'territory baseline leaked from previous episode');
        first = false;
        return 0; // STOP is edge zero when there are no attacks.
      }
      terminals++;
      first = true;
      assert(frame.won === 0 || frame.won === 1);
      assert(frame.placement >= 0 && frame.placement <= 1);
      console.log(
        `[client] episode ${terminals} done: winner=${frame.winner} won=${frame.won} ` +
          `delta=${deltaTerritory.toFixed(1)} elims=${elimsByLearner} obs_so_far=${observations}`
      );
      if (terminals === 3) socket.destroy();
    },
  });
  assert.equal(terminals, 3);
  assert(observations > 0, 'no observation frames received');
  assert(sawDelta, 'every territory delta was zero');
  return (
    `${observations} shaped observations, ${terminals} episodes, ` +
    'per-episode reset + non-trivial territory signal verified.'
  );
});
