// One synchronous arena match per seed. The socket worker emits a length-prefixed
// observation and wakes this thread with the learner's chosen edge index.
// Run with --port=0 for an assigned port. --episodes=0 runs until disconnect.
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { pathToFileURL } from 'node:url';
import { numArg, parseFlags } from './lib/cli-args.mjs';

import { createBotState } from '../src/arena/botState.js';
import { encodeObservationForInference } from '../src/arena/encodeObservation.js';
import { DEFAULT_MAX_TURNS } from '../src/arena/matchRunner.js';
import { BC_POLICY } from '../src/ai/bcPolicyWeights.js';

import { checkEpisodeWidth, runSelfPlayEpisode } from './lib/ppo-env.mjs';
import { makeLeague } from './lib/ppo-league.mjs';
import {
  makeInMemoryStore,
  makeSharedDiskStore,
  writeJsonAtomic,
} from './lib/ppo-league-store.mjs';
import { buildObsFrame, serializeObsFrame } from './lib/obs-frame.mjs';
import { createRewardShapingTracker } from './lib/ppo-reward-shaping.mjs';

const STATUS = 0;
const ACTION = 1;
const ST_WAITING = 0;
const ST_CLOSED = 2;

class EnvClosed extends Error {}

const KNOWN_FLAGS = new Set([
  'host',
  'port',
  'players',
  'learner-seat',
  'max-areas',
  'max-turns',
  'episodes',
  'seed-base',
  'opponents',
  'decision-timeout-ms',
  'snapshot-manifest',
  'snapshot-pool-cap',
  'reserve-baselines',
  'pfsp-epsilon',
  'pfsp-k',
  'snapshot-store',
  'league-state-dir',
  'league-dump-every',
  'reward-shaping',
]);

export { numArg };
export function parseArgs(argv) {
  return parseFlags(argv, KNOWN_FLAGS);
}

// Memory runs persist only by explicit request. Disk stores can share their
// manifest directory, with one state file and one book shard per seed base.
export function resolveLeaguePersistence(opts, { seedBase, snapshotManifest }) {
  const snapshotStore = opts['snapshot-store'] ?? 'memory';
  if (snapshotStore !== 'memory' && snapshotStore !== 'disk') {
    throw new Error(`--snapshot-store=${snapshotStore} unknown (expected memory|disk).`);
  }

  const leagueStateDir =
    opts['league-state-dir'] ??
    (snapshotStore === 'disk' && snapshotManifest ? dirname(snapshotManifest) : null);
  if (snapshotStore === 'disk' && !leagueStateDir) {
    throw new Error(
      '--snapshot-store=disk needs a shared directory: pass --league-state-dir=<dir> or ' +
        '--snapshot-manifest=<path> (whose dir is then used for the win-rate shards).'
    );
  }
  const store =
    snapshotStore === 'disk'
      ? makeSharedDiskStore({ dir: leagueStateDir, workerId: String(seedBase) })
      : makeInMemoryStore();
  const leagueStatePath = leagueStateDir
    ? join(leagueStateDir, `league-state-${seedBase}.json`)
    : null;
  return { store, snapshotStore, leagueStateDir, leagueStatePath };
}

// Write the cursor before the shard. A crash may miss a few pairwise results,
// but it must never replay seeds already credited to the persisted book.
export function makeCheckpointDumper({
  leagueStatePath,
  league,
  store,
  writeJson = writeJsonAtomic,
  maxConsecutiveFailures = 10,
}) {
  let dumpFailures = 0;
  let consecutiveDumpFailures = 0;
  const dump = () => {
    if (!leagueStatePath) return;
    try {
      writeJson(leagueStatePath, league.toJSON());
      store.flush();
      consecutiveDumpFailures = 0;
    } catch (err) {
      dumpFailures++;
      process.stderr.write(
        `[ppo-env-server] league-state dump #${dumpFailures} failed: ${err.message}\n`
      );
      if (++consecutiveDumpFailures >= maxConsecutiveFailures) {
        throw new Error(
          `PPO env-server: ${consecutiveDumpFailures} consecutive league-state dumps failed to ` +
            `${leagueStatePath} — checkpoint path unwritable; aborting (last: ${err.message}).`
        );
      }
    }
  };
  return { dump, getDumpFailures: () => dumpFailures };
}

export function formatDoneLine(played, s, dumpFailures) {
  return (
    `PPO_ENV_SERVER DONE episodes=${played} decisiveGames=${s.decisiveGames} ` +
    `truncatedGames=${s.truncatedGames} decisiveRate=${s.decisiveRate.toFixed(4)} ` +
    `poolSize=${s.poolSize} loadedSnapshots=${s.loadedSnapshots} bookSize=${s.bookSize} ` +
    `episodeCount=${s.episodeCount} refreshSkips=${s.refreshSkips} ` +
    `noSeatBeatGames=${s.noSeatBeatGames} dumpFailures=${dumpFailures}`
  );
}

// The saved episode count includes losses before the learner could act.
// A finite --episodes is the total across restarts.
export function resumeStartEpisode(league) {
  return league.stats().episodeCount;
}

export function shouldRunEpisode(ep, episodes) {
  return episodes === 0 || ep < episodes;
}

// Terminal frames use the learner's seat, even if an opponent made the final
// move. With shaping off the frame must stay byte-identical to the base wire.
export function makeShapedEmission({ shapingTracker, maxAreas, learnerSeat }) {
  function frame(encoded, botState, seat, meta) {
    const input = { encoded, botState, maxAreas, ...meta };
    if (shapingTracker) {
      input.shaped = true;
      const territories = botState.players[seat].territories;
      Object.assign(input, shapingTracker.frameSignals(territories));
    }
    return buildObsFrame(input);
  }

  return {
    onStart: state => shapingTracker?.reset(state),
    decisionFrame: (encoded, state) => frame(encoded, state, state.myPlayer),
    terminalFrame: (encoded, state, meta) => frame(encoded, state, learnerSeat, meta),
    wrapOnTurn(failIfLost) {
      if (!shapingTracker) return failIfLost;
      return (_turnNumber, state, currentPlayerId) => {
        shapingTracker.recordTurn(state, currentPlayerId);
        failIfLost();
      };
    },
  };
}

// Complete checkpoint validation and recovery before opening the learner socket.
export async function openLeague(opts) {
  const seedBase = numArg(opts, 'seed-base', 1);
  const learnerSeat = numArg(opts, 'learner-seat', 0);
  const playerCount = numArg(opts, 'players', 7);
  const snapshotManifest = opts['snapshot-manifest'] ?? null;
  const { store, leagueStateDir, leagueStatePath } = resolveLeaguePersistence(opts, {
    seedBase,
    snapshotManifest,
  });
  const dumpEvery = numArg(opts, 'league-dump-every', 50);
  if (!Number.isInteger(dumpEvery) || dumpEvery < 1) {
    throw new Error(
      `--league-dump-every must be a positive integer, got ${opts['league-dump-every']}.`
    );
  }

  if (leagueStateDir) mkdirSync(leagueStateDir, { recursive: true });
  const league = makeLeague({
    baselineCsv: opts.opponents ?? 'ai_bc',
    count: playerCount - 1,
    learnerSeat,
    snapshotManifest,
    poolCap: numArg(opts, 'snapshot-pool-cap'),
    reserveBaselines: numArg(opts, 'reserve-baselines'),
    pfspEpsilon: numArg(opts, 'pfsp-epsilon'),
    pfspK: numArg(opts, 'pfsp-k'),
    store,
  });

  if (leagueStatePath && existsSync(leagueStatePath)) {
    const summary = await league.restore(JSON.parse(readFileSync(leagueStatePath, 'utf8')));
    process.stderr.write(
      `[ppo-env-server] resumed league from ${leagueStatePath}: ${JSON.stringify(summary)}\n`
    );
  }

  const checkpointer = makeCheckpointDumper({ leagueStatePath, league, store });
  return { learnerSeat, seedBase, league, store, leagueStatePath, dumpEvery, checkpointer };
}

async function main() {
  // The trainer may close its stdout reader before the final health line.
  process.stdout.on('error', () => {});

  const opts = parseArgs(process.argv.slice(2));
  const host = opts.host ?? '127.0.0.1';
  const port = numArg(opts, 'port', 0);
  const maxAreas = numArg(opts, 'max-areas', BC_POLICY.config.maxAreas);
  checkEpisodeWidth(maxAreas);
  const maxTurns = numArg(opts, 'max-turns', DEFAULT_MAX_TURNS);
  const episodes = numArg(opts, 'episodes', 0);
  const decisionTimeoutMs = numArg(opts, 'decision-timeout-ms', 120000);

  const rewardShaping = numArg(opts, 'reward-shaping', 0) !== 0;
  const { learnerSeat, seedBase, league, store, leagueStatePath, dumpEvery, checkpointer } =
    await openLeague(opts);
  let bookedSinceDump = 0;
  const shapingTracker = rewardShaping ? createRewardShapingTracker(learnerSeat) : null;
  const shapedEmission = makeShapedEmission({ shapingTracker, maxAreas, learnerSeat });

  if (leagueStatePath) {
    process.on('SIGTERM', () => {
      checkpointer.dump();
      process.exit(143);
    });
  }

  const sab = new SharedArrayBuffer(8);
  const ctrl = new Int32Array(sab);
  const worker = new Worker(new URL('./lib/ppo-socket-worker.mjs', import.meta.url), {
    workerData: { sab, host, port },
  });

  let closed = false;
  const { promise: connected, resolve: connectedResolve } = Promise.withResolvers();
  function workerFailure(kind, message) {
    process.stderr.write(`[ppo-env-server] ${kind}: ${message}\n`);
    process.exitCode = 1;
    closed = true;
    connectedResolve();
  }
  worker.on('message', msg => {
    switch (msg.type) {
      case 'listening':
        process.stdout.write(`PPO_ENV_SERVER LISTENING ${msg.host} ${msg.port}\n`);
        break;
      case 'connected':
        connectedResolve();
        break;
      case 'closed':
        closed = true;
        break;
      case 'server-error':
        workerFailure('server error', msg.message);
        break;
      case 'worker-error':
        workerFailure('worker reported', msg.message);
        break;
    }
  });
  worker.on('error', err => workerFailure('worker error', err.message));

  function sendFrame(type, frame) {
    const bytes = serializeObsFrame(frame).buffer;
    worker.postMessage({ type, frame: bytes }, [bytes]);
  }

  // A thrown bot decision forfeits one turn. Remember the cause and rethrow
  // from onTurn so a disconnect or protocol error stops the whole episode.
  let lostError = null;
  let decisionsThisEpisode = 0;

  const chooseAction = (encoded, botState) => {
    decisionsThisEpisode++;

    Atomics.store(ctrl, STATUS, ST_WAITING);
    sendFrame('obs', shapedEmission.decisionFrame(encoded, botState));
    Atomics.wait(ctrl, STATUS, ST_WAITING, decisionTimeoutMs > 0 ? decisionTimeoutMs : Infinity);
    const status = Atomics.load(ctrl, STATUS);
    if (status === ST_CLOSED) {
      lostError = new EnvClosed('learner disconnected');
      throw lostError;
    }
    if (status === ST_WAITING) {
      lostError = new Error(
        `PPO env-server: no action within ${decisionTimeoutMs}ms — learner unresponsive or worker died.`
      );
      throw lostError;
    }

    const idx = Atomics.load(ctrl, ACTION);
    const n = encoded.moves.length;
    if (idx < 0 || idx >= n) {
      lostError = new Error(
        `PPO env-server: learner action ${idx} out of range [0, ${n}) — action-space desync ` +
          `(check the trainer's MAX_EDGES / action masking).`
      );
      throw lostError;
    }
    return idx;
  };

  const failIfLost = () => {
    if (lostError) throw lostError;
  };

  const onTurnFn = shapedEmission.wrapOnTurn(failIfLost);
  let played = 0;
  let consecutiveZeroDecision = 0;
  const MAX_CONSECUTIVE_ZERO_DECISION = 1000;
  try {
    await connected;

    const resumeEp = resumeStartEpisode(league);
    if (resumeEp > 0) {
      process.stderr.write(
        `[ppo-env-server] resuming episode loop at ep=${resumeEp} (seed-cursor).\n`
      );
    }
    for (let ep = resumeEp; shouldRunEpisode(ep, episodes); ep++) {
      if (closed || lostError) break;

      await league.refresh();
      store.refreshGlobal();
      const seed = seedBase + ep;
      decisionsThisEpisode = 0;
      const { opponents, drawn } = league.draw(seed);
      let result;
      try {
        result = runSelfPlayEpisode({
          seed,
          opponents,
          learnerSeat,
          maxAreas,
          maxTurns,
          chooseAction,
          onStart: shapedEmission.onStart,
          onTurn: onTurnFn,
          terminateOnElimination: true,
        });
      } catch (err) {
        if (err instanceof EnvClosed) break;
        throw err;
      }

      // Book even a zero-decision elimination, but never emit an orphan terminal.
      league.recordResult(drawn, result);

      if (leagueStatePath && ++bookedSinceDump >= dumpEvery) {
        bookedSinceDump = 0;
        checkpointer.dump();
      }

      if (decisionsThisEpisode === 0) {
        if (++consecutiveZeroDecision > MAX_CONSECUTIVE_ZERO_DECISION) {
          throw new Error(
            `PPO env-server: ${consecutiveZeroDecision} consecutive zero-decision episodes ` +
              `(learner eliminated before acting every time) — check the opponents/learner-seat config.`
          );
        }
        continue;
      }
      consecutiveZeroDecision = 0;

      // winner=-1 covers both early losses and turn-limit truncation.
      // Only a truncation bootstraps the trainer's value estimate.
      const termState = createBotState(result.finalState, learnerSeat);
      const termEnc = encodeObservationForInference(termState, { maxAreas });

      const termFrame = shapedEmission.terminalFrame(termEnc, termState, {
        terminal: 1,
        winner: result.winner ?? -1,
        won: result.won,
        truncated: result.truncated ? 1 : 0,
        placement: result.placement,
      });
      sendFrame('terminal', termFrame);
      played++;
      // Give the worker time to flush and report a closed client.
      await new Promise(res => setImmediate(res));
    }

    checkpointer.dump();
    const s = league.stats();
    const dumpFailures = checkpointer.getDumpFailures();
    const doneLine = formatDoneLine(played, s, dumpFailures);
    process.stdout.write(`${doneLine}\n`);

    // The Python parent consumes only LISTENING on stdout. Mirror health to stderr.
    const healthWarn = s.refreshSkips > 0 || s.noSeatBeatGames > 0 || dumpFailures > 0;
    process.stderr.write(`[ppo-env-server]${healthWarn ? ' WARN' : ''} ${doneLine}\n`);
  } catch (err) {
    try {
      const s = league.stats();
      process.stderr.write(
        `[ppo-env-server] WARN ABNORMAL EXIT ${formatDoneLine(played, s, checkpointer.getDumpFailures())}\n`
      );
    } catch {
      // Preserve the original error if even the diagnostic fails.
    }
    throw err;
  } finally {
    await shutdownWorker(worker);
  }
}

async function shutdownWorker(worker) {
  await new Promise(resolve => {
    function finish() {
      clearTimeout(timeout);
      worker.off('message', onMsg);
      resolve();
    }
    function onMsg(msg) {
      if (msg.type === 'shutdown-done') finish();
    }
    const timeout = setTimeout(finish, 500).unref();
    worker.on('message', onMsg);
    worker.postMessage({ type: 'shutdown' });
  });
  await worker.terminate();
}

const isEntryPoint =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isEntryPoint) {
  main().catch(err => {
    process.stderr.write(`[ppo-env-server] fatal: ${err.stack || err.message}\n`);
    process.exitCode = 1;
  });
}
