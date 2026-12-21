import { parentPort, workerData } from 'node:worker_threads';
import { resolveBotsByName } from './selfplay-core.mjs';
import { runProbeShard } from './ppo-probe-core.mjs';

const seats = resolveBotsByName(workerData.seatNames);
parentPort.postMessage(runProbeShard({ ...workerData, seats }));
