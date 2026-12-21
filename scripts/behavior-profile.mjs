#!/usr/bin/env node
// Each bot and the control play the same seats against a fixed field on
// identical maps. Keep per-run measurements and provenance for separation.
// npm run behavior:profile -- --bots Blitz,Survivor --control Conqueror --json

import { execFileSync } from 'node:child_process';
import { cliArgs, integerArg } from './lib/cli-args.mjs';
import { BUILT_IN_BOTS } from '../src/arena/builtInBots.js';
import { makeBC } from '../src/ai/ai_bc.js';
import { loadExportedPolicy } from './lib/load-bc-policy.mjs';
import { runSweep, sweepStride } from './lib/behavior-sweep.mjs';
import {
  DEFAULT_OPPONENTS,
  die,
  log,
  names,
  thresholds,
  writeReport,
} from './lib/behavior-cli.mjs';
import {
  summarizeAxis,
  compareToControl,
  signatureDetail,
  holmSignatures,
  parseBotSpec,
  AXES,
  PERSONA_SIGNATURES,
  SIGNATURE_FAMILY_SIZE,
  isLiveRun,
  evaluateClockHack,
  evaluateScavenge,
  panelVerdict,
  NEAR_CAP_WINDOW,
} from './lib/behavior-core.mjs';

const flags = cliArgs(
  ['runs', 'games', 'reference', 'control', 'bots', 'opponents', 'mde', 'holm-family'],
  { switches: ['no-quarantine', 'json'] }
);
const runCount = integerArg(flags, 'runs', 10, 2);
const gamesPerRun = integerArg(flags, 'games', 30);
const referenceName = flags.reference ?? 'Lookahead';
const controlSpec = parseBotSpec(flags.control ?? 'Defensive');
const controlName = controlSpec.name;
const botSpecs = names(flags.bots ?? 'Strategist').map(parseBotSpec);
const opponentSpecs = names(flags.opponents ?? DEFAULT_OPPONENTS).map(parseBotSpec);
const opponentNames = opponentSpecs.map(s => s.name);
const quarantine = !flags['no-quarantine'];
const { mde } = thresholds(flags.mde);
const holmFamily = flags['holm-family'] == null ? null : integerArg(flags, 'holm-family');

if (!botSpecs.length) die('Invalid --bots: need at least one bot to profile.');
if (new Set(opponentNames).size !== opponentNames.length) {
  die(
    `--opponents has duplicate names: [${opponentNames.join(', ')}]. Each seat must be distinct.`
  );
}

// Profile a bot once even when it is also named as the control.
const profileSpecs = new Map();
for (const spec of [...botSpecs, controlSpec]) {
  const previous = profileSpecs.get(spec.name);
  if (previous && previous.weightsPath !== spec.weightsPath) {
    die(`Conflicting policies for "${spec.name}". Give each checkpoint a distinct name.`);
  }
  profileSpecs.set(spec.name, spec);
}
const profiledNames = [...profileSpecs.keys()];
const collide = profiledNames.filter(n => opponentNames.includes(n));
if (collide.length) {
  die(
    `Profiled bot(s) [${collide.join(', ')}] also appear in --opponents. The profiled seat must be disjoint from the fixed field.`
  );
}
if (!opponentNames.includes(referenceName)) {
  die(`--reference "${referenceName}" must be one of --opponents (it fills a seat).`);
}

const loadedBots = [];
async function resolveSpec({ name, weightsPath }) {
  if (!name) die('A bot spec has an empty name (expected Name or Name=path/to/weights.js).');
  if (weightsPath == null) {
    const bot = BUILT_IN_BOTS.find(b => b.name === name);
    if (!bot)
      die(
        `Unknown bot "${name}". Available built-ins: ${BUILT_IN_BOTS.map(b => b.name).join(', ')} (or pass ${name}=path/to/weights.js).`
      );
    return bot;
  }
  if (!weightsPath)
    die(`Weights bot "${name}" has an empty path (expected ${name}=path/to/weights.js).`);
  try {
    const { policy, parity, params } = await loadExportedPolicy({ weightsPath, label: name });
    loadedBots.push({ name, params, parity, weightsPath });
    return { name, fn: makeBC({ policy }) };
  } catch (err) {
    die(`\nFailed to load weights bot "${name}" (${weightsPath}): ${err.stack ?? err.message}`);
  }
}

const opponents = [];
for (const spec of opponentSpecs) opponents.push(await resolveSpec(spec));
const profiled = [];
for (const spec of profileSpecs.values()) profiled.push(await resolveSpec(spec));

for (const name of profiledNames) {
  if (name === controlName) continue;
  const signature = PERSONA_SIGNATURES[name];
  if (!signature) continue;
  const missing = signature.axes.map(a => a.axis).filter(axis => mde[axis] == null);
  if (missing.length)
    die(
      `Persona "${name}" has signature axes with no registered MDE: [${missing.join(', ')}]. Add them to DEFAULT_MDE or pass --mde.`
    );
}
// At most one test per registered persona, even in a partial run.
if (holmFamily != null && holmFamily < SIGNATURE_FAMILY_SIZE) {
  die(
    `--holm-family ${holmFamily} is below the registered family size (${SIGNATURE_FAMILY_SIZE} — PERSONAS §10.5). The registered family may grow, never shrink.`
  );
}

const fieldSize = opponents.length + 1;
const stride = sweepStride(gamesPerRun);
log(
  `Behavioral profile: ${runCount} runs × ${gamesPerRun} games × ${fieldSize} rotations ` +
    `(${runCount * gamesPerRun * fieldSize} matches/bot)`
);
log(`  profiled: ${profiledNames.join(', ')}   control: ${controlName}`);
log(
  `  field (${fieldSize} seats): [profiled] + ${opponentNames.join(', ')}   ref: ${referenceName}`
);
for (const lb of loadedBots) {
  log(
    `  loaded ${lb.name}: ${lb.params.toLocaleString()} params, ` +
      `parity ${lb.parity.toExponential(1)} (${lb.weightsPath})`
  );
}
log(`  quarantine forced-end games: ${quarantine ? 'on' : 'off'}\n`);

const start = Date.now();
const options = { opponents, runCount, gamesPerRun, stride, quarantine };
const runs = new Map();
const rates = [];
let played = 0;
let quarantined = 0;
for (const bot of profiled) {
  const sweep = runSweep(bot, options);
  runs.set(bot.name, sweep.perRun);
  rates.push([bot.name, sweep.quarantined / sweep.played]);
  played += sweep.played;
  quarantined += sweep.quarantined;
}
const totalRate = quarantined / played;
const elapsed = ((Date.now() - start) / 1000).toFixed(1);
log(
  `\nDone in ${elapsed}s — ${played} matches, ${quarantined} quarantined (${(totalRate * 100).toFixed(2)}%)\n`
);

// Stamp the checkout containing this script, even if launched from elsewhere.
function gitRevision() {
  const git = (...argv) =>
    execFileSync('git', argv, { encoding: 'utf8', cwd: import.meta.dirname, stdio: 'pipe' }).trim();
  try {
    const sha = git('rev-parse', '--short', 'HEAD');
    return git('status', '--porcelain', '--untracked-files=no') ? `${sha}-dirty` : sha;
  } catch {
    return null; // Exported checkout with no Git metadata.
  }
}

const controlRuns = runs.get(controlName);
const report = {
  config: {
    runs: runCount,
    games: gamesPerRun,
    rotations: fieldSize,
    stride,
    reference: referenceName,
    control: controlName,
    opponents: opponentNames,
    opponentSpecs,
    fieldSize,
    generatedAt: new Date().toISOString(),
    gitSha: gitRevision(),
    mde,
    quarantine: { on: quarantine, rate: totalRate, ratePerBot: Object.fromEntries(rates) },
  },
  bots: profiledNames.map(name => {
    const perRun = runs.get(name);
    const metrics = Object.fromEntries(
      AXES.map(axis => [axis, summarizeAxis(perRun.map(r => r[axis]))])
    );
    const vsControl = name === controlName ? null : compareToControl(perRun, controlRuns);
    const sig = PERSONA_SIGNATURES[name];
    return {
      name,
      weightsPath: profileSpecs.get(name).weightsPath,
      metrics,
      vsControl,
      signature:
        sig && vsControl ? { persona: name, ...signatureDetail(sig, vsControl, mde) } : null,
      clockHack: vsControl ? evaluateClockHack(vsControl) : null,
      scavenge: vsControl ? evaluateScavenge(vsControl) : null,
      liveRuns: perRun.filter(isLiveRun).length,
      perRun,
    };
  }),
};
const signed = report.bots.filter(b => b.signature);
report.holm = signed.length
  ? holmSignatures(
      signed.map(b => ({ persona: b.name, detail: b.signature })),
      { familySize: holmFamily }
    )
  : null;
if (flags.json) writeReport(report);

const fmt = m =>
  m == null
    ? '—'
    : m.ci == null
      ? `${m.mean.toFixed(2)} n${m.n}`
      : `${m.mean.toFixed(2)}±${m.ci.toFixed(2)}`;
const fmtDelta = c => `Δ${c.delta.toFixed(2)} [${c.lo.toFixed(2)},${c.hi.toFixed(2)}]`;
const headline = ['winPct', 'aggression', 'avgDiceReserve', 'kills', 'turnsToWin', 'avgPlacement'];
for (const b of report.bots) {
  const rate = report.config.quarantine.ratePerBot[b.name] ?? 0;
  if (b.liveRuns === 0) {
    log(
      `  WARNING: ${b.name} — all ${runCount} runs fully quarantined ` +
        `(${(rate * 100).toFixed(1)}% of games); no behavioral data.`
    );
  } else if (b.liveRuns < runCount) {
    log(
      `  NOTE: ${b.name} — only ${b.liveRuns}/${runCount} runs carry data ` +
        `(quarantine ${(rate * 100).toFixed(1)}%).`
    );
  } else if (rate > 0.1) {
    log(`  NOTE: ${b.name} — quarantine rate ${(rate * 100).toFixed(1)}% (sample reduced).`);
  }
}
log('');
log(['Bot'.padEnd(14), ...headline.map(h => h.padStart(16))].join(''));
log('-'.repeat(14 + headline.length * 16));
for (const b of report.bots) {
  log([b.name.padEnd(14), ...headline.map(h => fmt(b.metrics[h]).padStart(16))].join(''));
}
log('');
for (const b of report.bots) {
  if (!b.vsControl) continue;
  const comparable = AXES.filter(a => b.vsControl[a]);
  if (comparable.length === 0) {
    log(
      `${b.name} vs ${controlName}: NO COMPARABLE DATA (insufficient paired runs after quarantine)`
    );
    continue;
  }
  const moved = comparable
    .filter(a => b.vsControl[a].verdict !== 'SAME')
    .map(a => {
      const c = b.vsControl[a];
      const nNote = c.n < runCount ? ` n${c.n}` : ''; // paired n below full run count
      return `${a} ${c.verdict} (Δ${c.delta.toFixed(2)}${nNote})`;
    });
  const minN = Math.min(...comparable.map(a => b.vsControl[a].n));
  const dataNote = minN < runCount ? ` [min paired n=${minN}/${runCount}]` : '';
  log(
    `${b.name} vs ${controlName}: ${moved.length ? moved.join(', ') : 'no axis differs'}${dataNote}`
  );
}

const fmtP = p => (p < 1e-3 ? p.toExponential(1) : p.toFixed(4));
if (signed.length) {
  log('');
  for (const b of signed) {
    const s = b.signature;
    const detail = s.axes
      .map(a => {
        const dir = a.direction === 'HIGHER' ? '↑' : '↓';
        if (a.delta == null) return `${a.axis}${dir} no data`;
        const why = a.ok ? 'ok' : !a.meetsMde ? `|Δ|<MDE(${a.mde})` : 'CI∌0';
        return `${a.axis}${dir} ${fmtDelta(a)} p=${fmtP(a.p)} ${why}`;
      })
      .join('; ');
    log(
      `${s.persona} signature (${s.rule}) vs ${controlName}: ${s.pass ? 'PASS ✓' : 'FAIL ✗'} — ${detail}`
    );
  }
  const h = report.holm;
  log('');
  log(
    `Holm confirmatory family: m=${h.familySize}` +
      `${holmFamily == null ? ' (registered, PERSONA_SIGNATURES)' : ' (--holm-family)'}, ` +
      `one-sided α=${h.alpha}`
  );
  for (const r of h.results) {
    if (r.p == null) {
      log(`  ${r.persona}: no p (a signature axis has no comparable data) → NOT CONFIRMED`);
      continue;
    }
    log(
      `  ${r.persona}: p=${fmtP(r.p)} → pAdj=${fmtP(r.pAdj)} ` +
        `(rank ${r.rank}, threshold ${fmtP(r.threshold)}) Holm ${r.holmReject ? '✓' : '✗'} · ` +
        `single-test ${r.unadjustedPass ? '✓' : '✗'} → ` +
        `${r.confirmatoryPass ? 'CONFIRMED ✓' : 'NOT CONFIRMED ✗'}`
    );
  }
}

function printTripwirePanel(key, header) {
  const scavenge = key === 'scavenge';
  const panelBots = report.bots.filter(b => b[key]);
  if (!panelBots.length) return;
  log('');
  log(header);
  for (const b of panelBots) {
    const panel = b[key];
    const rowStr = panel.rows
      .map(r => {
        const dir = r.direction === 'HIGHER' ? '↑' : '↓';
        const tag = r.role === 'cosignal' ? ' (co)' : '';
        const own = scavenge ? ` ${fmt(b.metrics[r.axis])}` : '';
        if (r.delta == null) return `${r.axis}${dir}${tag}${own} Δ no data`;
        return `${r.axis}${dir}${tag}${own} ${fmtDelta(r)} ${r.fired ? 'FIRED' : 'clear'}`;
      })
      .join('; ');
    const verdict = panelVerdict(panel);
    const co = panel.coSignal ? ' +co-signal' : '';
    const ctx = scavenge ? `kills ${fmt(b.metrics.kills)} — ` : '';
    log(`  ${b.name}: ${verdict}${co} — ${ctx}${rowStr}`);
  }
}

printTripwirePanel(
  'clockHack',
  `Clock-hack tripwire (§10.4) vs ${controlName} — near-cap window ${NEAR_CAP_WINDOW} turns:`
);
printTripwirePanel(
  'scavenge',
  `Scavenge tripwire (§10.3) vs ${controlName} — per-kill victim context ` +
    `(KILL-gate for Predator arms, §10.8):`
);
