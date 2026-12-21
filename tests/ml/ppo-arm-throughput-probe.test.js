import {
  armSeedBase,
  classifyThroughput,
  runTimedProbeShard,
  sumArmShards,
  summarizeContention,
  validateArmProbeConfig,
} from '../../scripts/lib/ppo-arm-probe-core.mjs';

const cfg = {
  learner: 'random',
  arms: 3,
  envsPerArm: 12,
  targetFps: 100,
  margin: 1.3,
  warmupMs: 15,
  measureMs: 25,
  cooldownMs: 1,
};

it('spaces all workers apart, including the baseline in the next arm slot', () => {
  for (let arm = 0; arm <= cfg.arms; arm++) {
    for (let worker = 0; worker < cfg.envsPerArm; worker++) {
      const start = armSeedBase(1, arm, worker, cfg.envsPerArm);
      expect(start).toBe(1 + (arm * 12 + worker) * 1_000_000);
    }
  }
  expect(armSeedBase(5, 2, 3, 4, 100)).toBe(1105);
});

it.each([
  ['arms', 0],
  ['envsPerArm', 1.5],
  ['warmupMs', -1],
  ['measureMs', 0],
  ['cooldownMs', Infinity],
  ['targetFps', 0],
  ['margin', 0.95],
  ['learner', 'bogus'],
])('rejects invalid %s before starting workers', (key, value) => {
  expect(() => validateArmProbeConfig({ ...cfg, [key]: value })).toThrow(key);
});

it('counts only measured decisions and includes the full final episode in elapsed time', () => {
  let ms = 0;
  const seeds = [];
  const result = runTimedProbeShard({
    ...cfg,
    seedBase: 70,
    prngSeed: 7,
    nowFn: () => ms,
    episodeFn({ seed, onObservation, terminateOnElimination }) {
      expect(terminateOnElimination).toBe(true);
      seeds.push(seed);
      ms += 10;
      for (let i = 0; i < 4; i++) onObservation();
    },
  });
  expect(seeds).toEqual([70, 71, 72, 73, 74, 75]);
  expect(result).toEqual({
    warmupEpisodes: 2,
    measuredEpisodes: 3,
    cooldownEpisodes: 1,
    elapsedMs: 30,
    learnerDecisions: 12,
    stepsPerSec: 400,
  });
});

it('adds simultaneous worker rates and compares the mean arm to an uncontended run', () => {
  const arm = sumArmShards([
    { stepsPerSec: 30, learnerDecisions: 65 },
    { stepsPerSec: 50, learnerDecisions: 105 },
  ]);
  expect(arm).toEqual({ stepsPerSec: 80, learnerDecisions: 170, workers: 2 });
  const result = summarizeContention(100, [arm.stepsPerSec, 70]);
  expect(result).toMatchObject({
    aggregateStepsPerSec: 150,
    meanArmStepsPerSec: 75,
    contentionPenalty: 0.25,
    aggregateSpeedup: 1.5,
    parallelEfficiency: 0.75,
  });
  expect(summarizeContention(100, [110, 120]).contentionPenalty).toBeLessThan(0);
  expect(() => summarizeContention(0, [100])).toThrow(/baseline/);
  expect(() => summarizeContention(100, [])).toThrow(/non-empty/);
});

it('uses inclusive target and headroom thresholds', () => {
  const verdict = fps => classifyThroughput(fps, cfg).verdict;
  expect([99, 100, 129, 130].map(verdict)).toEqual(['RED', 'YELLOW', 'YELLOW', 'GREEN']);
  expect(classifyThroughput(100, { ...cfg, margin: 1 }).verdict).toBe('GREEN');
});
