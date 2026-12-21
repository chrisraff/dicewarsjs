import { parentPort, workerData } from 'node:worker_threads';
import { resolveBotsByName } from './selfplay-core.mjs';
import { runTimedProbeShard } from './ppo-arm-probe-core.mjs';

const seats = resolveBotsByName(workerData.seatNames);
parentPort.postMessage(runTimedProbeShard({ ...workerData, seats }));
