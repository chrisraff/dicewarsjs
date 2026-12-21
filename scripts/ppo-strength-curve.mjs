#!/usr/bin/env node

// D-29: grade the producer index in batch or watch mode. See
// docs/ml-bot/STRENGTH_CURVE.md for the CLI and confirmation protocol.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { runMatch } from '../src/arena/matchRunner.js';
import { BUILT_IN_BOTS } from '../src/arena/builtInBots.js';
import { makeBC } from '../src/ai/ai_bc.js';
import { ENCODING_VERSION, SUPPORTED_ENCODING_VERSIONS } from '../src/arena/encodeObservation.js';
import { cliArgs, integerArg } from './lib/cli-args.mjs';
import { loadExportedPolicy } from './lib/load-bc-policy.mjs';
import { LOOKAHEAD_PIN, gateOpponents } from './lib/ppo-gate-core.mjs';
import {
  analyzeCurve,
  buildMeta,
  gradeCheckpoint,
  metaMismatches,
  parseIndex,
  planCurveWork,
  pointLine,
  readStrengthRows,
  renderAnalysis,
  toCsv,
  writeRowsAtomic,
} from './lib/strength-curve-core.mjs';

const args = cliArgs(
  [
    'eval-dir',
    'runs',
    'games',
    'every-n',
    'max-points',
    'poll-sec',
    'seedbase',
    'rsync-from',
    'out',
    'ref',
  ],
  { switches: ['watch', 'csv', 'test-retest'], repeat: 'ref' }
);

function die(msg) {
  console.error(`\nCurve scorer aborted: ${msg}`);
  process.exit(1);
}

const evalDir = args['eval-dir'];
if (!evalDir) die('--eval-dir is required (a Phase-0 producer dir containing index.jsonl)');
const runs = integerArg(args, 'runs', 20, 2);
const games = integerArg(args, 'games', 150);
const everyN = integerArg(args, 'every-n', 1);
const maxPoints = integerArg(args, 'max-points', 0, 0);
const pollSec = integerArg(args, 'poll-sec', 60, 5);
const seedBase = integerArg(args, 'seedbase', 0, Number.MIN_SAFE_INTEGER);
const knobs = { runs, games, seedBase, everyN };
const watch = args.watch;
const wantCsv = args.csv;
const testRetest = args['test-retest'];
const rsyncFrom = args['rsync-from'] ?? null;
const outPath = args.out ?? join(evalDir, 'strength.jsonl');

const indexPath = join(evalDir, 'index.jsonl');
const outStem = outPath.replace(/\.jsonl$/, '');
const metaPath = `${outStem}.meta.json`;
if (watch && testRetest) die('--test-retest is a batch-mode calibration. Run it without --watch.');
if (rsyncFrom) mkdirSync(evalDir, { recursive: true });
else if (!existsSync(evalDir)) die(`--eval-dir ${evalDir} does not exist`);

// A new seat changes all rotations, so --ref only names bots already playing.
const refs = (args.ref ?? []).flatMap(value => value.split(','));
const refNames = [...new Set(['PPO', ...refs.map(s => s.trim()).filter(Boolean)])];
const baseFieldNames = gateOpponents(BUILT_IN_BOTS).map(b => b.name);
for (const ref of ['Lookahead', ...refNames]) {
  if (!baseFieldNames.includes(ref)) {
    die(
      `--ref "${ref}" is not an in-field bot — references are tallied IN-field, never seated ` +
        `(field: ${baseFieldNames.join(', ')})`
    );
  }
}

const gitSha = (() => {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
})();

const deps = {
  loadPolicy: loadExportedPolicy,
  makeBot: makeBC,
  builtInBots: BUILT_IN_BOTS,
  matchFn: runMatch,
  supportedEncodingVersions: SUPPORTED_ENCODING_VERSIONS,
  onRunComplete: (done, total) => process.stdout.write(`\r  runs: ${done}/${total}`),
  onMatchError: ({ seed, rotation, error }) =>
    console.error(`\n[curve] match failed (seed ${seed}, rot ${rotation}): ${error.message}`),
};

async function grade(indexRow) {
  const result = await gradeCheckpoint({ indexRow, evalDir, knobs, refNames, gitSha, deps });
  process.stdout.write('\n');
  return result;
}

const currentMeta = buildMeta({
  knobs,
  baseFieldNames,
  refNames,
  gitSha,
  encodingVersion: ENCODING_VERSION,
  lookaheadPin: LOOKAHEAD_PIN,
  evalDir,
});
const tbHint = join(dirname(evalDir.replace(/\/+$/, '')), 'tb', 'progress-*.csv');

function syncEvalDir() {
  const src = `${rsyncFrom.replace(/\/+$/, '')}/`;
  const dst = `${evalDir.replace(/\/+$/, '')}/`;
  try {
    execFileSync('rsync', ['-az', src, dst], { stdio: ['ignore', 'inherit', 'inherit'] });
  } catch (err) {
    console.error(`[curve] rsync-pull failed (${err.message}) — continuing with the local copy`);
  }
}

function readMeta() {
  try {
    return JSON.parse(readFileSync(metaPath, 'utf8'));
  } catch (err) {
    die(
      `strength.meta.json at ${metaPath} is unreadable (${err.message}) — a torn or hand-edited file; delete it to regenerate.`
    );
  }
}

const writeMeta = meta => writeFileSync(metaPath, `${JSON.stringify(meta, null, 2)}\n`);

function ensureMetaCompatible() {
  if (!existsSync(metaPath)) {
    mkdirSync(dirname(metaPath), { recursive: true });
    return writeMeta(currentMeta);
  }
  const existing = readMeta();
  const { hard, gitShaDrift } = metaMismatches(existing, currentMeta);
  if (hard.length > 0) {
    die(
      `grading conditions differ from the existing curve at ${metaPath}:\n  - ${hard.join('\n  - ')}\n` +
        `Rows would not be comparable. Grade to a different --out (new curve), or restore the knobs.`
    );
  }
  if (gitShaDrift) {
    console.error(`[curve] note: git SHA drifted since the curve started (${gitShaDrift})`);
  }
}

const byStep = (a, b) => a.step - b.step;
function persist(rows) {
  writeRowsAtomic(outPath, rows.sort(byStep));
  if (wantCsv) writeFileSync(`${outStem}.csv`, toCsv(rows));
}

function loudRegressionAlert(slump) {
  const bar = '█'.repeat(74);
  console.error(`\n${bar}`);
  console.error(
    `█ REGRESSION ALERT: steps ${slump.steps.join(', ')} test significantly below the running best (step ${slump.refStep})`
  );
  console.error(`█ Diagnose: join that step range against ${tbHint}`);
  console.error(`█ (train/approx_kl, entropy_loss, value_loss — detect AND diagnose)`);
  console.error(bar);
}

function encodingAbort(res) {
  const headline =
    res.reason === 'incompatible-widths'
      ? `checkpoint is stamped encodingVersion ${res.version} (supported) but its feature widths ` +
        `break the live encoder (ENCODING_VERSION ${ENCODING_VERSION}) — a layout/contract mismatch, ` +
        `not a version problem`
      : `checkpoint encodingVersion ${res.version} is outside SUPPORTED_ENCODING_VERSIONS ` +
        `[${SUPPORTED_ENCODING_VERSIONS.join(', ')}] (live ENCODING_VERSION ${ENCODING_VERSION})`;
  die(
    `${headline} — a property of the whole run, so nothing here is gradeable at HEAD. Re-export ` +
      `the stream from its .pt checkpoints with the matching exporter ` +
      `(python -m dicewars_bc.export_weights --ckpt <ckpt>.pt ...), or grade at the matching git SHA.${
        res.error ? `\nLoader said: ${res.error}` : ''
      }`
  );
}

async function walkOnce() {
  if (rsyncFrom) syncEvalDir();
  if (!existsSync(indexPath)) {
    if (!watch) die(`no index.jsonl in ${evalDir} — is this a Phase-0 producer eval dir?`);
    console.error(`[curve] ${indexPath} not there yet — retry next poll`);
    return null;
  }

  const index = parseIndex(readFileSync(indexPath, 'utf8'));
  const existing = readStrengthRows(outPath);
  for (const warning of [...index.warnings, ...existing.warnings])
    console.error(`[curve] ${warning}`);
  // Only a clean empty index means the trainer rolled back all steps.
  // A torn index is unreadable and must not erase the previous grades.
  if (!index.rows.length && index.warnings.length) {
    if (!watch) die('index.jsonl has no parseable rows');
    console.error('[curve] index.jsonl has no parseable rows — retry next poll');
    return null;
  }
  const {
    kept: rows,
    dropped,
    skippedBySubsample: skipped,
    deferred,
    toGrade,
    eligibleSteps,
  } = planCurveWork({ indexRows: index.rows, existingRows: existing.rows, everyN, maxPoints });
  if (dropped.length) {
    console.error(
      `[curve] dropping ${dropped.length} row(s) whose steps vanished from the index (trainer resume rolled them back): steps ${dropped.map(r => r.step).join(', ')}`
    );
    persist(rows);
  }
  if (skipped.length)
    console.log(
      `[curve] --every-n ${everyN}: skipping ${skipped.length} checkpoint(s) (steps ${skipped.map(r => r.step).join(', ')})`
    );
  if (deferred.length)
    console.log(
      `[curve] --max-points ${maxPoints}: deferring ${deferred.length} checkpoint(s) (next: step ${deferred[0].step})`
    );

  let gradedNow = 0;
  let failed = 0;
  let notSynced = 0;
  for (const indexRow of toGrade) {
    console.log(`[curve] grading ${indexRow.id} (step ${indexRow.step}) ...`);
    const res = await grade(indexRow);
    if (res.kind === 'not-synced') {
      notSynced++;
      console.log(
        `[curve] ${indexRow.id}: artifacts not yet synced (${res.missing.join(', ')}) — ` +
          `retry next ${watch ? 'poll' : 'walk'}`
      );
      continue;
    }
    if (res.kind === 'encoding-abort') encodingAbort(res);
    rows.push(res.row);
    persist(rows);
    console.log(`[curve] ${pointLine(res.row)}`);

    // An old failed checkpoint must not abort a recovering walk. Count
    // only new grades from this poll, excluding files awaiting sync.
    gradedNow++;
    if (res.row.status !== 'ok') failed++;
    if (gradedNow >= 3 && failed * 2 > gradedNow) {
      die(
        `${failed}/${gradedNow} checkpoints graded this session failed (>50%) — the producer/export stream looks systematically broken; fix it before grading further.`
      );
    }
    if (watch && res.row.status === 'ok') {
      const { activeSlump } = analyzeCurve(rows, { indexSteps: eligibleSteps });
      if (activeSlump) loudRegressionAlert(activeSlump);
    }
  }
  return { rows, indexCount: index.rows.length, gradedNow, notSynced, eligibleSteps };
}

function printSummary({ rows, eligibleSteps }) {
  if (!rows.length) return;
  const analysis = analyzeCurve(rows, { indexSteps: eligibleSteps });
  console.log('');
  for (const row of rows.sort(byStep)) console.log(pointLine(row));
  console.log('');
  console.log(renderAnalysis(analysis, { tbHint, knobs, evalDir }).join('\n'));
  return analysis.best;
}

async function runTestRetest(best) {
  const { rows } = parseIndex(readFileSync(indexPath, 'utf8'));
  const indexRow = rows.find(r => r.step === best.step);
  if (!indexRow) {
    console.error('[curve] --test-retest: best step missing from index');
    return;
  }
  console.log(
    `[curve] test-retest: re-grading ${indexRow.id} at identical settings ` +
      `(same seeds — post-#151 every built-in is seed-pure, so this is a harness-determinism ` +
      `check: a same-commit retest is byte-identical, spread exactly 0) ...`
  );
  const res = await grade(indexRow);
  if (res.kind !== 'row' || res.row.status !== 'ok') {
    console.error(`[curve] test-retest failed: ${JSON.stringify(res.kind)}`);
    return;
  }
  const first = best.delta;
  const retest = res.row.deltaVsLook;
  const spread = Math.abs(retest.mean - first.mean);
  console.log(`[curve] test-retest: first Δlook ${first.mean}, retest ${retest.mean}`);
  console.log(
    spread === 0
      ? `[curve] test-retest spread: 0.00 pp — byte-identical ✓ (harness determinism holds, [D-34])`
      : `[curve] test-retest spread: ${spread.toFixed(2)} pp — NONZERO: reintroduced entropy, ` +
          `or the first grade ran at a different commit (see the gitSha drift note, if any)`
  );
  const meta = readMeta();
  meta.testRetest = {
    step: indexRow.step,
    first,
    retest,
    spreadPp: Number(spread.toFixed(2)),
    at: new Date().toISOString(),
  };
  writeMeta(meta);
}

console.log(
  `[D-29] strength-curve scorer — eval dir ${evalDir}\n` +
    `knobs: ${runs} runs x ${games} games (seedbase ${seedBase}, held constant across the curve), ` +
    `refs in-field: Lookahead + ${refNames.join(', ')}\n` +
    `field (${baseFieldNames.length}+CP): ${baseFieldNames.join(', ')}\n` +
    `provenance: git ${gitSha}, encoding v${ENCODING_VERSION}, lookahead @${LOOKAHEAD_PIN}, out ${outPath}\n`
);

ensureMetaCompatible();

if (!watch) {
  const result = await walkOnce();
  const { rows, indexCount, gradedNow, notSynced } = result;
  if (!indexCount) die('index.jsonl has no parseable rows');
  // A short or resumed walk can fail without reaching the three-point threshold.
  if (!rows.some(row => row.status === 'ok')) {
    const failed = rows.length;
    die(
      `0 usable (ok) points of ${indexCount} index rows` +
        `${failed ? ` (${failed} recorded as failed)` : ''}` +
        `${notSynced ? ` (${notSynced} awaiting artifact sync)` : ''} — ` +
        `nothing gradeable; a broken/unsynced stream must not exit 0.`
    );
  }
  if (gradedNow === 0) console.log('[curve] up to date — no new checkpoints to grade');
  const best = printSummary(result);
  if (testRetest) await runTestRetest(best);
} else {
  console.log(`[curve] watch mode: polling every ${pollSec}s (Ctrl-C for final summary)\n`);
  let latest;
  process.on('SIGINT', () => {
    console.log('\n[curve] watch interrupted — final state:');
    if (latest) printSummary(latest);
    process.exit(0);
  });
  for (;;) {
    const result = await walkOnce();
    if (result) latest = result;
    if (result?.gradedNow) {
      console.log(`[curve] ${result.gradedNow} new point(s) this poll`);
      printSummary(result);
    }
    await new Promise(resolve => setTimeout(resolve, pollSec * 1000));
  }
}
