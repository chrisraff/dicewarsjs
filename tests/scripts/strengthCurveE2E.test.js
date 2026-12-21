import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { runMatch } from '../../src/arena/matchRunner.js';
import { BUILT_IN_BOTS } from '../../src/arena/builtInBots.js';
import { makeBC } from '../../src/ai/ai_bc.js';
import { SUPPORTED_ENCODING_VERSIONS } from '../../src/arena/encodeObservation.js';
import { loadExportedPolicy } from '../../scripts/lib/load-bc-policy.mjs';
import {
  CANDIDATE_KEY,
  analyzeCurve,
  gradeCheckpoint,
  parseIndex,
  planCurveWork,
} from '../../scripts/lib/strength-curve-core.mjs';

// The smoke test needs two independent blocks and one rotation per block.
// Only the full acceptance run has enough games to test a strength difference.
const full = process.env.CURVE_ACCEPTANCE === '1';
const knobs = full ? { runs: 10, games: 27 } : { runs: 2, games: 9 };
const ppo = {
  weights: resolve('src/ai/ppoPolicyWeights.js'),
  fixture: resolve('tests/fixtures/bc/ppoForwardCases.json'),
};
const bc = {
  weights: resolve('src/ai/bcPolicyWeights.js'),
  fixture: resolve('tests/fixtures/bc/forwardCases.json'),
};
const deps = {
  loadPolicy: loadExportedPolicy,
  makeBot: makeBC,
  builtInBots: BUILT_IN_BOTS,
  matchFn: runMatch,
  supportedEncodingVersions: SUPPORTED_ENCODING_VERSIONS,
};

it(
  'grades the shipped PPO and BC policies and isolates a corrupt export',
  async ({ onTestFinished }) => {
    const evalDir = mkdtempSync(join(tmpdir(), 'curve-e2e-'));
    onTestFinished(() => rmSync(evalDir, { recursive: true, force: true }));
    const fixture = join(evalDir, 'corrupt.json');
    const poisoned = JSON.parse(readFileSync(ppo.fixture, 'utf8'));
    poisoned.cases[0].logits[0] += 5;
    writeFileSync(fixture, JSON.stringify(poisoned));

    const exports = full ? [ppo, bc, bc] : [ppo, bc];
    const index = [...exports, { ...ppo, fixture }]
      .map((files, i) => JSON.stringify({ id: `eval-${i + 1}M`, step: (i + 1) * 1e6, ...files }))
      .join('\n');
    const { rows: indexRows, warnings } = parseIndex(index);
    expect(warnings).toEqual([]);

    const graded = [];
    for (const indexRow of planCurveWork({ indexRows, existingRows: [] }).toGrade) {
      const result = await gradeCheckpoint({ indexRow, evalDir, knobs, deps });
      expect(result.kind).toBe('row');
      graded.push(result.row);
    }
    expect(graded).toHaveLength(exports.length + 1);
    expect(graded.at(-1)).toMatchObject({
      status: 'parity-failed',
      error: expect.stringMatching(/parity FAIL/),
    });
    expect(planCurveWork({ indexRows, existingRows: graded }).toGrade).toEqual([]);
    for (const row of graded.slice(0, -1)) {
      expect(row.status).toBe('ok');
      expect(row.games).toBe(knobs.runs * knobs.games);
      expect(row.weightsSha256).toMatch(/^[0-9a-f]{64}$/);
      expect(row.parity).toBeLessThan(1e-3);
      for (const bot of [CANDIDATE_KEY, 'Lookahead', 'PPO']) {
        expect(row.perRunWin[bot]).toHaveLength(knobs.runs);
      }
      expect(row.perRunPlacement).toHaveLength(knobs.runs);
    }

    if (full) {
      const [peak, drop] = graded;
      expect(peak.deltaVsLook.mean).toBeGreaterThan(drop.deltaVsLook.mean + 10);
      expect(analyzeCurve(graded).regressions).toMatchObject([{ refStep: 1e6, steps: [2e6, 3e6] }]);
    }
  },
  full ? 600_000 : 120_000
);
