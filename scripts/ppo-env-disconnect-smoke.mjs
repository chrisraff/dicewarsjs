// Get a decision in flight before dropping the connection, stalling, or
// sending an invalid index. Only a deliberate disconnect should exit cleanly.
import assert from 'node:assert/strict';
import { runServer, smoke } from './lib/ppo-smoke.mjs';

async function scenario(label, expectedCode) {
  let observations = 0;
  const watchdog = label === 'watchdog';
  const ms = await runServer({
    args: watchdog ? ['--decision-timeout-ms=700'] : [],
    timeout: watchdog ? 6700 : 10000,
    expectedCode,
    onFrame(frame, socket) {
      if (frame.terminal) return;
      if (++observations === 1) return frame.numEdges - 1;
      if (label === 'disconnect') {
        console.log('[disconnect] disconnecting mid-decision (no reply)');
        socket.destroy();
      } else if (watchdog) {
        console.log('[watchdog] going silent mid-decision (socket stays open)');
      } else {
        console.log(`[desync] sending out-of-range action ${frame.numEdges + 5}`);
        return frame.numEdges + 5;
      }
    },
  });
  assert(observations >= 2, `[${label}] expected two observations before the loss`);
  console.log(`[${label}] PASS: server exited ${expectedCode} after ${ms}ms (${observations} obs)`);
}

await smoke('LOST-LEARNER SMOKE', async () => {
  await scenario('disconnect', 0);
  await scenario('watchdog', 1);
  await scenario('desync', 1);
  return 'disconnect (exit 0), watchdog (exit 1), desync (exit 1) all prompt';
});
