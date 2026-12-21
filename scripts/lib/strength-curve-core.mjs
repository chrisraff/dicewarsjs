import { createHash } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { mean, meanCi, meanSe, tCritOneSided } from './stats.mjs';
import { buildGateField, classifyGate, pairedDelta, runGateSweep } from './ppo-gate-core.mjs';

// Keep the per-run key fixed as CP-<step> changes across the curve.
export const CANDIDATE_KEY = 'candidate';
export const checkpointName = step => `CP-${step}`;
const byStep = (a, b) => a.step - b.step;

// An rsync pull can expose an incomplete line in either file. Report it
// without losing subsequent checkpoints or interrupting watch mode.
function parseRows(text, source, required, valid) {
  const rows = [];
  const warnings = [];
  for (const [i, raw] of text.split('\n').entries()) {
    const line = raw.trim();
    if (!line) continue;
    const where = `${source} line ${i + 1}`;
    let row;
    try {
      row = JSON.parse(line);
    } catch {
      warnings.push(`${where}: unparsable JSON — skipped`);
      continue;
    }
    if (!Number.isFinite(row?.step) || !valid(row)) {
      warnings.push(`${where}: missing ${required} — skipped`);
    } else rows.push(row);
  }
  return { rows, warnings };
}

export function parseIndex(text) {
  const { rows, warnings } = parseRows(
    text,
    'index',
    'id/step/weights',
    row => typeof row.id === 'string' && typeof row.weights === 'string'
  );
  const unique = new Map();
  for (const row of rows.sort(byStep)) {
    if (unique.has(row.step))
      warnings.push(`duplicate step ${row.step} in index — keeping the last row`);
    unique.set(row.step, row);
  }
  return { rows: [...unique.values()], warnings };
}

export function readStrengthRows(path) {
  if (!existsSync(path)) return { rows: [], warnings: [] };
  return parseRows(
    readFileSync(path, 'utf8'),
    path,
    'step/status',
    row => typeof row.status === 'string'
  );
}

export function writeRowsAtomic(path, rows) {
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, rows.map(r => JSON.stringify(r)).join('\n') + (rows.length ? '\n' : ''));
  renameSync(tmp, path);
}

// A trainer rollback can remove steps. Keep every indexed result, including
// permanent failures. Only the intentionally subsampled steps may be skipped
// when testing for consecutive regressions or plateaus.
export function planCurveWork({ indexRows, existingRows, everyN = 1, maxPoints = 0 }) {
  const indexSteps = new Set(indexRows.map(r => r.step));
  const dropped = [];
  const kept = [];
  for (const row of existingRows) (indexSteps.has(row.step) ? kept : dropped).push(row);
  const graded = new Set(kept.map(r => r.step));
  const eligibleSteps = [];
  const skippedBySubsample = [];
  const toGrade = [];
  const deferred = [];
  for (const [i, row] of indexRows.entries()) {
    const eligible = everyN <= 1 || i % everyN === 0;
    if (eligible) eligibleSteps.push(row.step);
    if (graded.has(row.step)) continue;
    if (!eligible) skippedBySubsample.push(row);
    else if (maxPoints > 0 && toGrade.length >= maxPoints) deferred.push(row);
    else toGrade.push(row);
  }
  return { toGrade, deferred, dropped, kept, skippedBySubsample, eligibleSteps };
}

const digest = data => createHash('sha256').update(data).digest('hex');
export const sha256File = path => digest(readFileSync(path));
export const fieldHash = names => digest(names.join('|')).slice(0, 12);

export function buildMeta({
  knobs,
  baseFieldNames,
  refNames,
  gitSha,
  encodingVersion,
  lookaheadPin,
  evalDir,
}) {
  return {
    createdAt: new Date().toISOString(),
    evalDir,
    gitSha,
    encodingVersion,
    lookaheadPin,
    baseFieldNames,
    fieldHash: fieldHash(baseFieldNames),
    candidateNamePattern: 'CP-<step>',
    refNames,
    knobs,
  };
}

// Subsampling can change which checkpoints are graded. Only changes to the
// conditions within a grade make existing samples incomparable.
export function metaMismatches(existing, current) {
  const hard = [];
  function compare(key, a, b) {
    if (a !== b) hard.push(`${key}: existing=${a} current=${b}`);
  }
  for (const key of ['runs', 'games', 'seedBase']) {
    compare(`knobs.${key}`, existing.knobs?.[key], current.knobs?.[key]);
  }
  for (const key of ['fieldHash', 'encodingVersion']) compare(key, existing[key], current[key]);
  compare(
    'refNames',
    JSON.stringify(existing.refNames ?? []),
    JSON.stringify(current.refNames ?? [])
  );
  const gitShaDrift =
    existing.gitSha && existing.gitSha !== current.gitSha
      ? `${existing.gitSha} -> ${current.gitSha}`
      : null;
  return { hard, gitShaDrift };
}

async function peekEncodingVersion(weightsPath) {
  try {
    const mod = await import(pathToFileURL(weightsPath).href);
    return mod.BC_POLICY?.encodingVersion ?? null;
  } catch {
    return null;
  }
}

const round = (v, dp) => Number(v.toFixed(dp));
const roundDelta = d => ({
  mean: round(d.mean, 2),
  ci: round(d.ci, 2),
  lo: round(d.lo, 2),
  hi: round(d.hi, 2),
});

// D-29 distinguishes three outcomes. Missing artifacts retry on the next
// walk, encoding incompatibilities stop the whole run, and individual
// failures are recorded as gaps with checkpoint and code provenance.
export async function gradeCheckpoint({
  indexRow,
  evalDir,
  knobs,
  refNames = ['PPO'],
  gitSha,
  deps,
}) {
  const { id, step, weights, fixture, createdAt } = indexRow;
  const resolvePath = p => (isAbsolute(p) ? p : join(evalDir, p));
  const weightsPath = resolvePath(weights);
  const fixturePath = fixture ? resolvePath(fixture) : undefined;
  const missing = [weightsPath, fixturePath].filter(p => p && !existsSync(p));
  if (missing.length) return { kind: 'not-synced', missing };

  const base = { id, step, indexCreatedAt: createdAt ?? null, ...(gitSha ? { gitSha } : {}) };
  function failed(status, err, extra) {
    const row = {
      ...base,
      status,
      error: err.message,
      ...extra,
      weightsSha256: sha256File(weightsPath),
      gradedAt: new Date().toISOString(),
    };
    return { kind: 'row', row };
  }

  let loaded;
  try {
    loaded = await deps.loadPolicy({ weightsPath, fixturePath, label: id });
  } catch (err) {
    // A bad fixture can fail before the loader reports an unsupported model.
    const version = await peekEncodingVersion(weightsPath);
    if (version != null && !deps.supportedEncodingVersions.includes(version)) {
      return { kind: 'encoding-abort', version, reason: 'unsupported-version', error: err.message };
    }
    return failed('parity-failed', err);
  }
  const { policy, parity, params } = loaded;
  const version = policy.encodingVersion;
  if (!deps.supportedEncodingVersions.includes(version)) {
    return { kind: 'encoding-abort', version, reason: 'unsupported-version' };
  }
  let bot;
  try {
    bot = deps.makeBot({ policy });
  } catch (err) {
    return { kind: 'encoding-abort', version, reason: 'incompatible-widths', error: err.message };
  }

  // Use in-field tallies. An extra seat would change every rotation.
  const cp = checkpointName(step);
  const field = buildGateField(deps.builtInBots, bot, cp);
  const refs = ['Lookahead', ...refNames.filter(n => n !== 'Lookahead')];
  const start = Date.now();
  let sweep;
  try {
    sweep = await runGateSweep({
      field,
      matchFn: deps.matchFn,
      runs: knobs.runs,
      gamesPerRun: knobs.games,
      seedBase: knobs.seedBase,
      tallyNames: [cp, ...refs],
      onRunComplete: deps.onRunComplete,
      onMatchError: deps.onMatchError,
    });
  } catch (err) {
    return failed('sweep-failed', err, { parity, params });
  }
  const wallClockSec = round((Date.now() - start) / 1000, 1);
  const { winPct, avgPlacement } = sweep.perRun[cp];
  const wins = meanCi(winPct);
  const perRunWin = { [CANDIDATE_KEY]: winPct };
  const results = {};
  for (const ref of refs) {
    perRunWin[ref] = sweep.perRun[ref].winPct;
    const delta = pairedDelta(winPct, perRunWin[ref]);
    // Test the raw interval before rounding for the persisted report.
    results[ref] = { delta: roundDelta(delta), verdict: classifyGate(delta) };
  }
  const { Lookahead, PPO, ...extraRefs } = results;
  const row = {
    ...base,
    status: 'ok',
    gradedAt: new Date().toISOString(),
    wallClockSec,
    weightsSha256: sha256File(weightsPath),
    parity,
    params,
    games: sweep.games,
    failedGames: sweep.failedGames,
    winPct: round(wins.mean, 2),
    winCi: round(wins.ci, 2),
    avgPlacement: round(mean(avgPlacement), 3),
    deltaVsLook: Lookahead.delta,
    verdictVsLook: Lookahead.verdict,
    ...(PPO ? { deltaVsPPO: PPO.delta, verdictVsPPO: PPO.verdict } : {}),
    ...(Object.keys(extraRefs).length ? { extraRefs } : {}),
    perRunWin,
    perRunPlacement: avgPlacement,
  };
  return { kind: 'row', row };
}

// One-sided paired t-test at alpha 0.05. With zero variance only the
// direction of the difference matters, and exact ties never qualify.
function significant(diffs, threshold, direction) {
  if (diffs.length < 2) return false;
  const { mean: average, se, n } = meanSe(diffs);
  const distance = direction * (average - threshold);
  return se === 0 ? distance > 0 : distance / se > tCritOneSided(n - 1);
}
export const testsBelow = (diffs, threshold = 0) => significant(diffs, threshold, -1);
export const testsAbove = (diffs, threshold = 0) => significant(diffs, threshold, 1);

function pairedDifferences(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return null;
  return a.map((v, i) => v - b[i]);
}

export function perRunDeltaVsRef(row, refName) {
  return pairedDifferences(row.perRunWin?.[CANDIDATE_KEY], row.perRunWin?.[refName]);
}

// Constant seed blocks pair run r across checkpoints. Never bridge a failed
// grade or an indexed checkpoint awaiting sync. A gap resets the consecutive
// window but leaves the best grade so far available for comparisons.
export function analyzeCurve(rows, { regressionK = 2, plateauK = 3, indexSteps } = {}) {
  const ok = rows.filter(r => r.status === 'ok').sort(byStep);
  const analysis = {
    points: ok.length,
    failedPoints: rows.length - ok.length,
    best: null,
    ties: [],
    regressions: [],
    activeSlump: null,
    plateauStep: null,
    divergence: null,
  };
  if (!ok.length) return analysis;

  const allSteps = new Set(indexSteps);
  for (const row of rows) allSteps.add(row.step);
  const positions = new Map([...allSteps].sort((a, b) => a - b).map((step, i) => [step, i]));
  const deltas = ok.map(r => perRunDeltaVsRef(r, 'Lookahead'));
  const steps = ok.map(r => r.step);
  let segmentStart = 0;
  let peak = 0;
  let streak = 0;
  let refStep;
  for (let i = 1; i < ok.length; i++) {
    if (positions.get(steps[i]) > positions.get(steps[i - 1]) + 1) {
      segmentStart = i;
      streak = 0;
    }

    // Discount selection bias by testing against the running best's lower CI bound.
    const diff = pairedDifferences(deltas[i], deltas[peak]);
    refStep = steps[peak];
    streak = diff && testsBelow(diff, -ok[peak].deltaVsLook.ci) ? streak + 1 : 0;
    if (streak === regressionK) {
      analysis.regressions.push({
        steps: steps.slice(i + 1 - streak, i + 1),
        endStep: steps[i],
        refStep,
      });
    }
    if (ok[i].deltaVsLook.mean > ok[peak].deltaVsLook.mean) peak = i;

    // Plateau starts at the first point with no paired gain over the next k grades.
    const start = i - plateauK;
    if (analysis.plateauStep === null && start >= segmentStart) {
      const flat = deltas.slice(start + 1, i + 1).every(d => {
        const gain = pairedDifferences(d, deltas[start]);
        return gain && !testsAbove(gain);
      });
      if (flat) analysis.plateauStep = steps[start];
    }
  }
  if (streak >= regressionK) analysis.activeSlump = { steps: steps.slice(-streak), refStep };

  const best = ok[peak];
  analysis.best = {
    step: best.step,
    id: best.id,
    delta: best.deltaVsLook,
    verdict: best.verdictVsLook,
  };
  analysis.ties = ok
    .filter(r => r !== best && r.deltaVsLook.hi >= best.deltaVsLook.lo)
    .map(r => r.step);

  // Descriptive only. Compare equal halves, dropping the middle of an odd series.
  if (ok.length >= 4) {
    const half = Math.floor(ok.length / 2);
    const first = ok.slice(0, half);
    const second = ok.slice(ok.length - half);
    const placementGain =
      mean(first.map(r => r.avgPlacement)) - mean(second.map(r => r.avgPlacement));
    const winGain =
      mean(second.map(r => r.deltaVsLook.mean)) - mean(first.map(r => r.deltaVsLook.mean));
    if (placementGain >= 0.15 && winGain < 1.0) {
      analysis.divergence = {
        placementGain: round(placementGain, 2),
        winDeltaGain: round(winGain, 1),
      };
    }
  }

  return analysis;
}

const CSV_COLUMNS = [
  ['id', r => r.id],
  ['step', r => r.step],
  ['status', r => r.status],
  ['winPct', r => r.winPct],
  ['winCi', r => r.winCi],
  ['deltaVsLook', r => r.deltaVsLook?.mean],
  ['ciVsLook', r => r.deltaVsLook?.ci],
  ['loVsLook', r => r.deltaVsLook?.lo],
  ['hiVsLook', r => r.deltaVsLook?.hi],
  ['verdictVsLook', r => r.verdictVsLook],
  ['deltaVsPPO', r => r.deltaVsPPO?.mean],
  ['ciVsPPO', r => r.deltaVsPPO?.ci],
  ['verdictVsPPO', r => r.verdictVsPPO],
  ['avgPlacement', r => r.avgPlacement],
  ['parity', r => r.parity],
  ['games', r => r.games],
  ['failedGames', r => r.failedGames],
  ['wallClockSec', r => r.wallClockSec],
  ['weightsSha256', r => r.weightsSha256],
];

/** Summary-fields CSV (per-run arrays live in the jsonl only). */
export function toCsv(rows) {
  const header = CSV_COLUMNS.map(([name]) => name).join(',');
  const lines = [...rows]
    .sort(byStep)
    .map(r => CSV_COLUMNS.map(([, get]) => get(r) ?? '').join(','));
  return `${[header, ...lines].join('\n')}\n`;
}

const signed = value => `${value >= 0 ? '+' : ''}${value.toFixed(1)}`;
const estimate = d => `${signed(d.mean)} ± ${d.ci.toFixed(1)}`;

export function pointLine(row) {
  const prefix = `${row.id}  step ${row.step}  `;
  if (row.status !== 'ok') return `${prefix}${row.status}: ${row.error}`;
  const ppo = row.deltaVsPPO ? `  ΔPPO ${signed(row.deltaVsPPO.mean)} ${row.verdictVsPPO}` : '';
  // A sweep can succeed despite some failed games. Preserve the warning in the summary.
  const warning =
    row.failedGames > 0 ? ` ⚠ ${row.failedGames}/${row.games + row.failedGames} games failed` : '';
  return (
    `${prefix}Δlook ${estimate(row.deltaVsLook)} ${row.verdictVsLook}${ppo}` +
    `  win ${row.winPct.toFixed(1)}%  place ${row.avgPlacement.toFixed(2)}  ${row.wallClockSec}s${warning}`
  );
}

export function renderAnalysis(analysis, ctx = {}) {
  const { points, failedPoints, best } = analysis;
  const failed = failedPoints ? ` + ${failedPoints} failed` : '';
  const lines = [`Curve: ${points} graded point(s)${failed}`];
  if (!best) return lines;

  lines.push(
    `Best (argmax — a selection, inflated ~+2 pp by winner's curse): step ${best.step} ` +
      `Δ vs Lookahead ${estimate(best.delta)} ` +
      `[${best.delta.lo.toFixed(1)}, ${best.delta.hi.toFixed(1)}] ${best.verdict}`
  );
  if (analysis.ties.length > 0) {
    lines.push(
      `  ties within CI (statistically indistinguishable): steps ${analysis.ties.join(', ')}`
    );
  }
  for (const reg of analysis.regressions) {
    lines.push(
      `⚠️ REGRESSION: steps ${reg.steps.join(', ')} test significantly below the running best ` +
        `(step ${reg.refStep}, one-sided paired t vs its lower CI bound, k=${reg.steps.length} consecutive)`
    );
    if (ctx.tbHint) {
      lines.push(
        `  diagnose (don't just detect): join steps ${reg.steps[0]}..${reg.endStep} against ` +
          `${ctx.tbHint} (train/approx_kl, entropy_loss, value_loss)`
      );
    }
  }
  if (analysis.plateauStep != null) {
    lines.push(
      `Plateau onset: step ${analysis.plateauStep} — no significant paired gain in the ` +
        `following points (honest framing: per-1M gains below ~2–3 pp are undetectable at this budget)`
    );
  }
  if (analysis.divergence) {
    lines.push(
      `Divergence flag (descriptive, never gated): placement improved ${analysis.divergence.placementGain} ` +
        `while Δwin% moved ${analysis.divergence.winDeltaGain} — a Survivor-style drift signal ` +
        `(placement is field-stable; win% flips with field composition)`
    );
  }
  const runs = ctx.knobs?.runs ?? 20;
  lines.push(
    '',
    'Confirmation protocol (MANDATORY before any ship decision — the curve was selection):',
    `  1. Re-grade the argmax (and any regression-flagged neighbor) at a fresh seedbase ` +
      `offset >= the run count, ideally 2x runs:`,
    `       npm run ppo:gate -- --weights ${ctx.evalDir ?? '<eval-dir>'}/eval-<step>.weights.js \\`,
    `         --name ${checkpointName('<step>')} --seedbase ${(ctx.knobs?.seedBase ?? 0) + Math.max(100, runs)} --runs ${runs * 2}`,
    "     The fresh-seed number is the checkpoint's reported strength.",
    '  2. Cross-check the top 1-2 checkpoints with `npm run arena:ml` — gate-field rank alone can mislead a ship decision.'
  );
  return lines;
}
