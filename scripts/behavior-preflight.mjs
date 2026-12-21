#!/usr/bin/env node
// Exit 1 for usage errors and 2 for a failed checkpoint or A/A. NC2 is
// informational because a saved strength curve may span several revisions.
import fs from 'node:fs';
import { cliArgs, integerArg } from './lib/cli-args.mjs';
import { BUILT_IN_BOTS } from '../src/arena/builtInBots.js';
import { makeBC } from '../src/ai/ai_bc.js';
import { loadExportedPolicy, siblingFixturePath } from './lib/load-bc-policy.mjs';
import { runSweep } from './lib/behavior-sweep.mjs';
import {
  DEFAULT_OPPONENTS,
  die,
  log,
  names,
  thresholds,
  writeReport,
} from './lib/behavior-cli.mjs';
import {
  signatureNoiseFloor,
  summarizeAaSample,
  SIGNATURE_AXES,
  DEFAULT_MDE,
} from './lib/behavior-core.mjs';

const USAGE =
  'Usage: behavior:preflight (--weights <eval-*.weights.js> | --bot <builtin>) ' +
  '[--fixture <path>] [--name <label>] [--opponents A,B,...] [--runs N] [--games N] ' +
  '[--divisor D] [--mde axis:value,...] [--curve <strength.jsonl|.meta.json>] ' +
  '[--no-quarantine] [--json]';
const flags = cliArgs(
  ['weights', 'bot', 'fixture', 'name', 'opponents', 'runs', 'games', 'divisor', 'mde', 'curve'],
  { switches: ['no-quarantine', 'json'] }
);

const { weights: weightsPath, bot: botName, fixture } = flags;
if (!!weightsPath === !!botName)
  die(`Provide exactly one of --weights <path> or --bot <builtin>. ${USAGE}`);
if (fixture && !weightsPath)
  die('--fixture only applies to --weights (a built-in --bot has no fixture).');
const baseName = flags.name ?? (weightsPath ? 'Base' : botName);
const runCount = integerArg(flags, 'runs', 8, 2);
const gamesPerRun = integerArg(flags, 'games', 20);
const divisor = Number(flags.divisor ?? 3);
const quarantine = !flags['no-quarantine'];
const opponentNames = names(flags.opponents ?? DEFAULT_OPPONENTS);
if (!Number.isFinite(divisor) || divisor <= 0)
  die(`--divisor must be a positive number (registered §10.5 value is 3). ${USAGE}`);
if (!opponentNames.length) die(`Need at least one --opponents entry (the A/A field). ${USAGE}`);

const { mde } = thresholds(flags.mde);
const mdeOverridden = SIGNATURE_AXES.filter(axis => mde[axis] !== DEFAULT_MDE[axis]);
const divisorOverridden = divisor !== 3;
const halt = [];

function builtin(name, flag) {
  const bot = BUILT_IN_BOTS.find(b => b.name.toLowerCase() === name.toLowerCase());
  if (!bot) die(`${flag} "${name}" is not a built-in bot. ${USAGE}`);
  return bot;
}

// Exercise both sides of the actual parity loader. A failure for a different
// reason does not establish that the missing-fixture guard fired.
const probePreflight = weightsPath
  ? {
      ran: true,
      weightsPath,
      fixturePath: fixture || siblingFixturePath(weightsPath),
      loaded: false,
      parity: null,
      params: null,
      fixturelessGuard: null,
      loadError: null,
    }
  : null;

async function probeCheckpoint(probe) {
  const load = fixturePath => loadExportedPolicy({ weightsPath, fixturePath, label: baseName });
  let loaded;
  try {
    loaded = await load(probe.fixturePath);
    probe.loaded = true;
    probe.parity = loaded.parity;
    probe.params = loaded.params;
  } catch (err) {
    probe.loadError = err.message;
    halt.push(`probe pre-flight: checkpoint failed to load — ${err.message}`);
    return null;
  }
  try {
    await load(`${weightsPath}.__preflight_absent__.fixture.json`);
    probe.fixturelessGuard = 'DID-NOT-FIRE';
    halt.push('probe pre-flight: a fixture-less checkpoint was NOT rejected (silent-accept risk)');
  } catch (err) {
    if (/parity fixture not found/.test(err.message)) probe.fixturelessGuard = 'fired';
    else {
      probe.fixturelessGuard = 'fired-other';
      halt.push(
        `probe pre-flight: the fixture-less load was rejected by an UNEXPECTED error (${err.message}) — the intended "parity fixture not found" guard did not fire, so the snapshot guard is not certified`
      );
    }
  }
  return { name: baseName, fn: makeBC({ policy: loaded.policy }) };
}

const baseBot = probePreflight ? await probeCheckpoint(probePreflight) : builtin(botName, '--bot');

function runControls() {
  const opponents = opponentNames.map(n => builtin(n, '--opponents entry'));
  if (opponents.some(o => o.name === baseBot.name)) {
    die(
      `The base "${baseBot.name}" also appears in --opponents; the profiled seat must be disjoint from the field. Rename with --name or drop it from --opponents.`
    );
  }
  const fieldSize = opponents.length + 1;
  const totalMatches = runCount * gamesPerRun * fieldSize * 2;
  log(`Wave-1 launch pre-flight (PERSONAS §10.7 item 5) — base ${baseBot.name}`);
  if (probePreflight)
    log(
      `  #97 checkpoint: ${weightsPath} (${probePreflight.params.toLocaleString()} params, parity ${probePreflight.parity.toExponential(1)})`
    );
  log(
    `  A/A field (${fieldSize} seats): [${baseBot.name}] + ${opponents.map(o => o.name).join(', ')}`
  );
  log(
    `  A/A sweep: ${runCount} runs × ${gamesPerRun} games × ${fieldSize} rot per arm ` +
      `(both arms SAME seeds — the maps cancel; post-#151 a fully-seeded built-in field yields ` +
      `identical arms, so the Δ is zero) — ${totalMatches} matches`
  );
  const changes = [];
  if (mdeOverridden.length) changes.push(`MDE overridden on [${mdeOverridden.join(', ')}]`);
  if (divisorOverridden) changes.push(`divisor ${divisor} (registered is 3)`);
  if (changes.length)
    log(
      `  ⚠ NON-REGISTERED noise floor: ${changes.join('; ')} — this is NOT the registered §10.5 A/A control.`
    );
  log('');

  const options = { opponents, runCount, gamesPerRun, quarantine };
  const armA = runSweep(baseBot, options, 'A/A arm A');
  const armB = runSweep(baseBot, options, 'A/A arm B');
  const nc1 = signatureNoiseFloor(armA.perRun, armB.perRun, mde, { divisor });
  const nc1Sample = summarizeAaSample(armA, armB, nc1);
  const pct = (n, d) => (d > 0 ? `${Math.round((100 * n) / d)}%` : 'n/a');
  if (nc1Sample.insufficient) {
    halt.push(
      `negative control 1 (A/A): could not run — only ` +
        `${Math.min(nc1Sample.liveRunsA, nc1Sample.liveRunsB)}/${runCount} live paired run(s) after ` +
        `quarantine (arm A ${pct(armA.quarantined, armA.played)}, arm B ` +
        `${pct(armB.quarantined, armB.played)} of games quarantined) — the base force-ends games or ` +
        `the field is broken; the harness noise floor is unverified.`
    );
  } else {
    if (!nc1Sample.zeroNoise) {
      halt.push(
        `negative control 1 (A/A): the two same-seed arms DIVERGED — since #151 every built-in is ` +
          `seed-pure, so ANY nonzero self-Δ means reintroduced entropy (a Math.random call in a ` +
          `bot or the harness, or cross-arm state leakage) — the [D-34] determinism tripwire`
      );
    }
    if (!nc1.pass) {
      halt.push(
        `negative control 1 (A/A): [${nc1.biased.join(', ')}] show a signature-sized self-difference ` +
          `(harness bias — the base differs from itself beyond MDE/${divisor})`
      );
    }
  }

  return { nc1, nc1Sample, nc2: readTestRetest(flags.curve) };
}

function readTestRetest(p) {
  if (!p) {
    return {
      source: null,
      testRetest: null,
      note: 'not provided — produce it with `npm run ppo:curve -- --eval-dir <dir> --test-retest`',
    };
  }
  const metaPath = p.replace(/\.jsonl$/, '.meta.json');
  if (!fs.existsSync(metaPath)) {
    return { source: metaPath, testRetest: null, note: `no meta sidecar at ${metaPath}` };
  }
  try {
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    if (meta.testRetest && Number.isFinite(meta.testRetest.spreadPp)) {
      return { source: metaPath, testRetest: meta.testRetest, note: null };
    }
    return {
      source: metaPath,
      testRetest: null,
      note: 'meta sidecar has no testRetest — re-run `ppo:curve --test-retest`',
    };
  } catch (err) {
    return { source: metaPath, testRetest: null, note: `unreadable meta: ${err.message}` };
  }
}

const { nc1, nc1Sample, nc2 } = baseBot ? runControls() : { nc1: null, nc1Sample: null, nc2: null };

if (flags.json)
  writeReport({
    config: {
      base: {
        name: baseBot?.name ?? baseName,
        weightsPath: weightsPath || null,
        params: probePreflight?.params ?? null,
        parity: probePreflight?.parity ?? null,
      },
      opponents: opponentNames,
      runs: runCount,
      games: gamesPerRun,
      divisor,
      quarantine,
      signatureAxes: SIGNATURE_AXES,
      mde: Object.fromEntries(SIGNATURE_AXES.map(a => [a, mde[a]])),
      mdeOverridden,
      divisorOverridden,
    },
    probePreflight,
    nc1,
    nc1Sample,
    nc2,
    halt: halt.length > 0,
    reasons: halt,
  });

if (probePreflight) {
  log('Probe pre-flight (#97 path):');
  log(
    probePreflight.loaded
      ? `  ✓ fixtured checkpoint loads + parity-checks (${probePreflight.parity.toExponential(1)})`
      : `  ✗ checkpoint FAILED to load — ${probePreflight.loadError}`
  );
  if (probePreflight.fixturelessGuard === 'fired') {
    log('  ✓ fixture-less input rejected loud — a snapshot cannot silently feed the probe');
  } else if (probePreflight.fixturelessGuard === 'fired-other') {
    log('  ✗ fixture-less input rejected by an UNEXPECTED error — the intended guard did not fire');
  } else if (probePreflight.fixturelessGuard === 'DID-NOT-FIRE') {
    log('  ✗ fixture-less input was ACCEPTED — the snapshot guard is broken');
  }
  log('');
}

if (nc1) {
  log(
    `Negative control 1 — A/A signature noise floor (Holm-corrected, 95% CI vs ±MDE/${divisor}):`
  );

  const row = (axis, delta, tol, verdict) =>
    log(axis.padEnd(16) + delta.padStart(18) + tol.padStart(10) + verdict.padStart(14));
  row('  axis', 'Δ (A−B)', 'tol', 'verdict');
  for (const r of nc1.axes) {
    const delta =
      r.delta == null ? '—' : `${r.delta >= 0 ? '+' : ''}${r.delta.toFixed(3)}±${r.ci.toFixed(3)}`;
    row(`  ${r.axis}`, delta, r.tol.toFixed(3), r.verdict);
  }
  const arm = (live, played, quar) =>
    `${live}/${runCount} live${quar > 0 ? ` (${quar}/${played} games quarantined)` : ''}`;
  const {
    liveRunsA,
    playedA,
    quarantinedA,
    liveRunsB,
    playedB,
    quarantinedB,
    insufficient,
    zeroNoise,
  } = nc1Sample;
  log(
    `  sample: arm A ${arm(liveRunsA, playedA, quarantinedA)}; arm B ${arm(liveRunsB, playedB, quarantinedB)}`
  );
  const uncertified = [...nc1.inconclusive, ...nc1.noData];
  if (uncertified.length) {
    const starved = quarantinedA > 0 || quarantinedB > 0;
    const diverged = !insufficient && !zeroNoise;
    const remedy = diverged
      ? 'the arms diverged (see HALT below) — find the entropy source; more runs will not certify'
      : starved
        ? 'games were quarantined (forced-end) — fix the base/field so games complete, not just more runs'
        : 'increase --runs/--games to certify their floor';
    log(
      `  NOTE: [${uncertified.join(', ')}] not yet CERTIFIED (CI too wide / no winners) — ` +
        `${remedy}.${diverged ? '' : ' Not a bias, does not halt.'}`
    );
  }
  if (zeroNoise) {
    log(
      '  ✓ the A/A arms are IDENTICAL (every signature axis Δ = 0, zero-width CI) — expected ' +
        'since #151 seeded every built-in bot. CERTIFIED is vacuous as a noise floor; the A/A ' +
        'instead certifies harness determinism ([D-34]).'
    );
  }
  if (insufficient) {
    log('  → NC1 HALT: the A/A could not run — too few games survived quarantine (see sample)');
  } else if (!zeroNoise) {
    log(
      '  → NC1 HALT: the same-seed arms DIVERGED — reintroduced entropy ' +
        `([D-34] determinism tripwire)${nc1.pass ? '' : `; Holm-BIASED: [${nc1.biased.join(', ')}]`}`
    );
  } else if (nc1.certified) {
    log('  → NC1 PASS — every signature axis CERTIFIED within the floor');
  } else {
    log('  → NC1 PASS (no bias) — but not all axes certified; see NOTE');
  }
  log('');
}
log('Negative control 2 — test-retest noise floor:');
if (nc2?.testRetest) {
  log(`  spread ${nc2.testRetest.spreadPp} pp at step ${nc2.testRetest.step} (${nc2.source})`);
  if (nc2.testRetest.spreadPp !== 0) {
    log(
      '  ⚠ nonzero — post-#151 a same-commit retest is byte-identical (spread 0.00): this ' +
        'recording either predates #151/crossed commits, or entropy was live when it was taken ' +
        '([D-34]). Re-run `ppo:curve --test-retest` at the current commit to tell which.'
    );
  }
} else {
  log(`  ${nc2?.note ?? 'not run'}`);
}
log('');
if (halt.length) {
  log(`PRE-FLIGHT HALT — do NOT launch the wave:`);
  for (const r of halt) log(`  • ${r}`);
  process.exitCode = 2;
} else {
  log(
    'PRE-FLIGHT CLEAR — the A/A arms are identical (see ✓ above): with a fully seeded field ' +
      '(all built-ins since #151) NC1 certifies harness determinism rather than a noise floor ' +
      '([D-34]); a divergence would have HALTed as reintroduced entropy.'
  );
}
