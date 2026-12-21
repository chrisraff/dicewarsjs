#!/usr/bin/env node
// Pair the per-run scalars in behavior:profile reports. Only registered
// axes can pass the ship gate. Descriptive differences remain in the output.
import fs from 'node:fs';
import { cliArgs } from './lib/cli-args.mjs';
import { die, log, names, thresholds, writeReport } from './lib/behavior-cli.mjs';
import {
  separationPair,
  assertPairableReports,
  descriptiveAxes,
  SEPARATION_AXES,
  KILLS_MDE_FRACTION,
  PERSONA_SIGNATURES,
  SHIPPED_BASE,
  DEFAULT_MDE,
} from './lib/behavior-core.mjs';

const USAGE =
  'Usage: behavior:separation <report.json> [more.json ...] [--bots A,B,...] ' +
  '[--mde axis:value,...] [--shipped A,B,...] [--json] [--require-separated] [--allow-sha-drift]';
const flags = cliArgs(['bots', 'mde', 'shipped'], {
  switches: ['json', 'require-separated', 'allow-sha-drift'],
  maxPaths: Infinity,
});
const { paths } = flags;
if (!paths.length) die(`Need at least one behavior:profile --json report. ${USAGE}`);
const requireSeparated = flags['require-separated'];
const { mde, overrides } = thresholds(flags.mde);
// An explicit kills MDE is absolute, even if it matches the profile default.
const relativeKills = !('kills' in overrides);
const mdeOverridden = SEPARATION_AXES.filter(axis =>
  axis === 'kills' ? !relativeKills : mde[axis] !== DEFAULT_MDE[axis]
);

const reports = paths.map(path => {
  try {
    return { path, report: JSON.parse(fs.readFileSync(path, 'utf8')) };
  } catch (err) {
    if (err instanceof SyntaxError)
      die(
        `"${path}" is not valid JSON (${err.message}) — expected a behavior:profile --json report.`
      );
    die(`Cannot read report "${path}": ${err.message}`);
  }
});
let shaDrift;
try {
  ({ shaDrift } = assertPairableReports(reports));
} catch (err) {
  die(err.message);
}
if (shaDrift) {
  if (!flags['allow-sha-drift']) {
    die(
      `git-SHA drift across reports (${shaDrift}). Cross-time "pairing" is not pairing (PERSONAS §10.5). Re-profile in one session or pass --allow-sha-drift if the commits are known behavior-identical.`
    );
  }
  log(
    `WARNING: pairing across git SHAs (${shaDrift}) — valid only if bot behavior is identical across those commits.`
  );
}

function select(flag, bots) {
  const want = names(flags[flag]);
  if (new Set(want).size !== want.length)
    die(`--${flag} has duplicate names: [${want.join(', ')}].`);
  const byName = new Map(bots.map(bot => [bot.name, bot]));
  const missing = want.filter(name => !byName.has(name));
  if (missing.length) {
    const reason = flag === 'bots' ? 'not found in the report(s)' : 'not among the selected bots';
    die(
      `--${flag} names ${reason}: [${missing.join(', ')}]. Available: ${[...byName.keys()].join(', ')}`
    );
  }
  return want.map(name => byName.get(name));
}

const allBots = reports.flatMap(({ path, report }) =>
  report.bots.map(b => ({
    name: b.name,
    from: path,
    weightsPath: b.weightsPath ?? null,
    liveRuns: b.liveRuns ?? null,
    perRun: b.perRun,
  }))
);
const selected = flags.bots?.trim() ? select('bots', allBots) : allBots;
const selectedNames = selected.map(b => b.name);
if (selected.length < 2)
  die(`Need >= 2 bots to pair (have ${selected.length}: ${selectedNames.join(', ') || 'none'}).`);

const shipped = flags.shipped?.trim();
if (shipped && !requireSeparated)
  die('--shipped only scopes the --require-separated gate; pass both.');
const defaultRoster = new Set([...Object.keys(PERSONA_SIGNATURES), SHIPPED_BASE]);
const rosterNames = shipped
  ? select('shipped', selected).map(b => b.name)
  : selectedNames.filter(name => defaultRoster.has(name));
if (requireSeparated && rosterNames.length < 2) {
  die(
    `--require-separated has nothing to gate: shipped-roster bots among the selected are [${rosterNames.join(', ') || 'none'}] (default roster = the PERSONA_SIGNATURES names + ${SHIPPED_BASE}; name versioned arms explicitly with --shipped A,B,...).`
  );
}

const sharedConfig = reports[0].report.config;
const runCount = sharedConfig.runs;
const pairs = [];
const matrix = selected.map(() => selected.map(() => '·'));
const roster = new Set(rosterNames);
const failingRosterPairs = [];
for (const [i, a] of selected.entries()) {
  for (let j = i + 1; j < selected.length; j++) {
    const b = selected[j];
    const sep = separationPair(a.perRun, b.perRun, mde, { relativeKills });
    const descriptive = descriptiveAxes(a.perRun, b.perRun);
    pairs.push({ a: a.name, b: b.name, ...sep, descriptive });
    const cell = !sep.comparable ? '—' : sep.separated ? '✓' : '✗';
    matrix[i][j] = matrix[j][i] = cell;
    if (roster.has(a.name) && roster.has(b.name) && !sep.separated)
      failingRosterPairs.push(`${a.name} × ${b.name}`);
  }
}

if (flags.json)
  writeReport({
    config: {
      reports: reports.map(({ path: p, report }) => ({
        path: p,
        gitSha: report.config.gitSha ?? null,
        generatedAt: report.config.generatedAt ?? null,
      })),
      runs: runCount,
      games: sharedConfig.games,
      stride: sharedConfig.stride,
      rotations: sharedConfig.rotations,
      fieldSize: sharedConfig.fieldSize,
      opponents: sharedConfig.opponents,
      quarantine: sharedConfig.quarantine?.on ?? null,
      separationAxes: SEPARATION_AXES,
      mde: {
        aggression: mde.aggression,
        turnsToWin: mde.turnsToWin,
        avgPlacement: mde.avgPlacement,
        kills: relativeKills
          ? { rule: 'relative', fraction: KILLS_MDE_FRACTION }
          : { rule: 'absolute', value: mde.kills },
      },
      mdeOverridden,
      deltaIs: 'a - b',
      bots: selected.map(b => ({
        name: b.name,
        from: b.from,
        weightsPath: b.weightsPath,
        liveRuns: b.liveRuns,
      })),
    },
    pairs,
    requireSeparated: requireSeparated
      ? {
          roster: rosterNames,
          mdeOverridden,
          failing: failingRosterPairs,
          pass: failingRosterPairs.length === 0,
        }
      : null,
  });

const killsMdeLabel = relativeKills
  ? `kills ${KILLS_MDE_FRACTION * 100}% of comparator (§10.3)`
  : `kills ${mde.kills}`;
log(
  `Separation matrix — ${selected.length} bots, paired at seed level over ` +
    `${runCount} runs × ${sharedConfig.games} games × ${sharedConfig.rotations} rotations`
);
const axesLine =
  `aggression ${mde.aggression}, turnsToWin ${mde.turnsToWin}, ` +
  `avgPlacement ${mde.avgPlacement}, ${killsMdeLabel}`;
if (mdeOverridden.length) {
  log(`  effective MDEs (OVERRIDDEN — not the registered §10.5 bars): ${axesLine}`);
  log(
    `  WARNING: --mde overrides deviate from the registered §10.5 bars on ` +
      `[${mdeOverridden.join(', ')}] — this run does not grade the registered protocol.`
  );
} else {
  log(`  registered axes (§10.5): ${axesLine}`);
}
for (const { path: p, report } of reports) {
  log(
    `  report: ${p} (git ${report.config.gitSha ?? 'unknown'}, ${report.config.generatedAt ?? 'no timestamp'})`
  );
}
for (const b of selected) {
  if (b.liveRuns === 0) {
    log(`  WARNING: ${b.name} — 0 live runs in its report; every pair with it is incomparable.`);
  }
}
log('');

const longest = Math.max(...selectedNames.map(name => name.length));
const nameW = Math.max(longest, 4) + 2;
const colW = Math.max(longest, 3) + 2;
const row = (name, cells) => log(name.padEnd(nameW) + cells.map(c => c.padStart(colW)).join(''));
row('', selectedNames);
selectedNames.forEach((name, i) => row(name, matrix[i]));
log('');

for (const p of pairs) {
  if (!p.comparable) {
    log(`${p.a} × ${p.b}: NO COMPARABLE DATA on the registered axes (insufficient paired runs)`);
    continue;
  }
  const verdict = p.separated ? `SEPARATED on ${p.onAxes.join(', ')}` : 'NOT SEPARATED';
  const detail = p.axes
    .map(d => {
      if (d.delta == null) return `${d.axis} no data`;
      const why = d.separated
        ? '✓'
        : d.mde == null
          ? 'uncalibrated (comparator kills ≈ 0)'
          : !d.meetsMde
            ? `|Δ|<MDE(${d.mdeBasis === 'relative' ? d.mde.toFixed(3) : d.mde})`
            : 'CI∋0';
      const nNote = d.n < runCount ? ` n${d.n}` : '';
      return `${d.axis} Δ${d.delta.toFixed(2)} [${d.lo.toFixed(2)}, ${d.hi.toFixed(2)}]${nNote} ${why}`;
    })
    .join(' | ');
  log(`${p.a} × ${p.b}: ${verdict}`);
  log(`  ${detail}`);
  const movers = p.descriptive.filter(d => d.verdict && d.verdict !== 'SAME');
  if (movers.length) {
    log(
      `  also differs (descriptive): ${movers.map(d => `${d.axis} (Δ${d.delta.toFixed(2)})`).join(', ')}`
    );
  }
}

if (requireSeparated) {
  log('');
  const overrideNote = mdeOverridden.length
    ? ' (at OVERRIDDEN MDEs — not the registered protocol)'
    : '';
  if (failingRosterPairs.length === 0) {
    log(
      `--require-separated: PASS${overrideNote} — every shipped-roster pair ` +
        `(${rosterNames.join(', ')}) separates on >= 1 registered axis.`
    );
  } else {
    log(
      `--require-separated: FAIL${overrideNote} — shipped pair(s) not separated: ` +
        `${failingRosterPairs.join('; ')} ` +
        `(§10.5: every shipped pair must separate on >= 1 registered axis at MDE).`
    );
    process.exitCode = 2;
  }
}
