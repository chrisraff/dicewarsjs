/**
 * Compare one training arm with a full concurrent wave (PERSONAS §10.7).
 * CPU-bound workers simulate the Node environments. Their rate is a ceiling
 * on trainer FPS because this probe excludes GPU inference and socket latency.
 * RED rules out a footprint. GREEN still needs confirmation on the target box.
 */
import { makeStubChooseAction, mulberry32 } from './ppo-probe-core.mjs';
import { runSelfPlayEpisode } from './ppo-env.mjs';

// A timed shard runs an unknown number of games. Space starting seeds far
// apart so workers and the separate baseline pass sample different maps.
export function armSeedBase(
  globalSeedBase,
  armIndex,
  workerIndex,
  workersPerArm,
  stride = 1_000_000
) {
  return globalSeedBase + (armIndex * workersPerArm + workerIndex) * stride;
}

export function validateArmProbeConfig(cfg) {
  for (const k of ['arms', 'envsPerArm']) {
    if (!Number.isInteger(cfg[k]) || cfg[k] <= 0) {
      throw new Error(`${k} must be a positive integer, got ${cfg[k]}.`);
    }
  }
  for (const k of ['warmupMs', 'measureMs', 'cooldownMs']) {
    if (!Number.isFinite(cfg[k]) || cfg[k] < 0)
      throw new Error(`${k} must be a non-negative number, got ${cfg[k]}.`);
  }
  if (!(cfg.measureMs > 0)) throw new Error(`measureMs must be > 0, got ${cfg.measureMs}.`);
  if (!Number.isFinite(cfg.targetFps) || cfg.targetFps <= 0)
    throw new Error(`targetFps must be a positive number, got ${cfg.targetFps}.`);
  if (!Number.isFinite(cfg.margin) || cfg.margin < 1)
    throw new Error(`margin must be ≥ 1 (env-sim headroom over target), got ${cfg.margin}.`);
  if (cfg.learner !== 'random' && cfg.learner !== 'stop')
    throw new Error(`learner must be random|stop, got "${cfg.learner}".`);
  return cfg;
}

// Fixed episode counts let the fastest worker finish early, reducing contention
// for its peers. Keep playing across warm-up and cooldown but only count learner
// decisions during measurement. Finish the last episode before computing its rate.
export function runTimedProbeShard({
  seats,
  learner,
  learnerSeat,
  maxAreas,
  maxTurns,
  seedBase,
  prngSeed,
  warmupMs,
  measureMs,
  cooldownMs,
  nowFn = () => performance.now(),
  episodeFn = runSelfPlayEpisode,
}) {
  const chooseAction = makeStubChooseAction(learner, mulberry32(prngSeed));
  let seed = seedBase;
  function play(onObservation) {
    episodeFn({
      seed: seed++,
      opponents: seats,
      learnerSeat,
      maxAreas,
      maxTurns,
      chooseAction,
      onObservation,
      terminateOnElimination: true,
    });
  }

  const ignore = () => {};
  function unmeasured(duration) {
    const start = nowFn();
    let episodes = 0;
    while (nowFn() - start < duration) {
      play(ignore);
      episodes++;
    }
    return episodes;
  }

  const warmupEpisodes = unmeasured(warmupMs);
  let learnerDecisions = 0;
  const count = () => {
    learnerDecisions++;
  };
  const start = nowFn();
  let measuredEpisodes = 0;
  do {
    play(count);
    measuredEpisodes++;
  } while (nowFn() - start < measureMs);
  const elapsedMs = nowFn() - start;
  const cooldownEpisodes = unmeasured(cooldownMs);
  return {
    learnerDecisions,
    measuredEpisodes,
    elapsedMs,
    stepsPerSec: elapsedMs > 0 ? (learnerDecisions * 1000) / elapsedMs : 0,
    warmupEpisodes,
    cooldownEpisodes,
  };
}

// Workers run concurrently, so add their rates, not their elapsed times.
export function sumArmShards(shards) {
  return {
    stepsPerSec: shards.reduce((a, s) => a + s.stepsPerSec, 0),
    learnerDecisions: shards.reduce((a, s) => a + s.learnerDecisions, 0),
    workers: shards.length,
  };
}

// Keep negative penalties and efficiencies above 1 visible as measurement noise.
export function summarizeContention(baselineArmStepsPerSec, contendedArmStepsPerSec) {
  if (!(baselineArmStepsPerSec > 0)) {
    throw new Error(
      `summarizeContention: baselineArmStepsPerSec must be > 0, got ${baselineArmStepsPerSec}.`
    );
  }
  if (!Array.isArray(contendedArmStepsPerSec) || contendedArmStepsPerSec.length === 0) {
    throw new Error('summarizeContention: contendedArmStepsPerSec must be a non-empty array.');
  }
  const arms = contendedArmStepsPerSec.length;
  const aggregate = contendedArmStepsPerSec.reduce((a, b) => a + b, 0);
  const meanArm = aggregate / arms;
  return {
    arms,
    baselineArmStepsPerSec,
    contendedArmStepsPerSec,
    aggregateStepsPerSec: aggregate,
    meanArmStepsPerSec: meanArm,
    // fraction each arm loses to the OTHER (arms-1) arms' contention (0 = no penalty; 1 = fully starved).
    contentionPenalty: 1 - meanArm / baselineArmStepsPerSec,
    // total useful work vs one arm alone (ideal = arms, i.e. perfect scaling).
    aggregateSpeedup: aggregate / baselineArmStepsPerSec,
    // aggregateSpeedup normalized to [0,1] (ideal = 1).
    parallelEfficiency: aggregate / baselineArmStepsPerSec / arms,
  };
}

export function classifyThroughput(meanArmStepsPerSec, { targetFps, margin }) {
  const floor = targetFps; // realized fps must reach this per arm to hold the wall estimate.
  const ceiling = targetFps * margin; // env-sim must clear this to leave room for GPU/wire on top.
  const headroom = meanArmStepsPerSec / targetFps; // ×target the env-sim ceiling reaches.
  let verdict;
  let note;
  if (meanArmStepsPerSec >= ceiling) {
    verdict = 'GREEN';
    note =
      `env-sim ceiling ${meanArmStepsPerSec.toFixed(0)}/arm ≥ ${margin}× target (${ceiling.toFixed(0)}); ` +
      `env-sim is not the bottleneck at this footprint — commit N_ENVS. GPU/latency set the realized fps.`;
  } else if (meanArmStepsPerSec >= floor) {
    verdict = 'YELLOW';
    note =
      `env-sim ceiling ${meanArmStepsPerSec.toFixed(0)}/arm clears the target (${floor.toFixed(0)}) but not the ` +
      `${margin}× margin (${ceiling.toFixed(0)}) — no room for GPU/wire overhead. Trim N_ENVS, stagger arms, ` +
      `or accept a slower wall, then re-probe.`;
  } else {
    verdict = 'RED';
    note =
      `env-sim ceiling ${meanArmStepsPerSec.toFixed(0)}/arm is BELOW the target (${floor.toFixed(0)}) with zero GPU ` +
      `cost — the wall blows out at this footprint. Reduce N_ENVS (fewer env-servers/arm) or run fewer arms concurrently.`;
  }
  return { verdict, targetFps, margin, headroom, floor, ceiling, note };
}
