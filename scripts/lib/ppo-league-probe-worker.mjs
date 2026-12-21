import { parentPort, workerData } from 'node:worker_threads';
import { runLeagueProbeShard } from './ppo-league-probe-core.mjs';

parentPort.postMessage(await runLeagueProbeShard(workerData));
