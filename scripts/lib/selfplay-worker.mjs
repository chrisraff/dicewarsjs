import { parentPort, workerData } from 'node:worker_threads';
import { resolveSeats, runFileShard } from './selfplay-core.mjs';

const { workerId, baseSeats } = workerData;
try {
  // Functions cannot cross worker boundaries. Resolve the same names locally.
  const bots = resolveSeats(baseSeats);
  const result = runFileShard({ ...workerData, bots }, progress =>
    parentPort.postMessage({ type: 'progress', workerId, ...progress })
  );
  parentPort.postMessage({ type: 'done', workerId, ...result });
} catch (err) {
  parentPort.postMessage({ type: 'error', workerId, message: err.message, stack: err.stack });
}
