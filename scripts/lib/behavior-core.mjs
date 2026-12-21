// EVAL_HARNESS.md defines the game → seed block → paired-run statistics.
import { mean, meanCi, meanSe, tSf, holmAdjust } from './stats.mjs';
import { pairedDelta, classifyGate } from './ppo-gate-core.mjs';
import { isStopMove } from '../../src/arena/trajectoryExport.js';
import { DEFAULT_MAX_TURNS } from '../../src/arena/matchRunner.js';

// Windows are player-turns, including the turn that wins the game.
export const NEAR_CAP_WINDOW = 50;
export const LATE_WINDOW = 50;

export function makeCapture(playerIndex) {
  const capture = {
    playerIndex,
    activeTurns: 0,
    territory: [],
    dice: [],
    largestGroup: [],
    kills: 0,
    killVictims: [],
    eliminatedAtTurn: null,
    zeroAttackTurns: 0,
    attacksByTurn: [],
  };

  // Older callers supply steps instead of the attack count now available onTurn.
  let stepAttacks;
  function onStep({ playerId, chosenMove }) {
    if (playerId === playerIndex)
      stepAttacks = (stepAttacks ?? 0) + Number(!isStopMove(chosenMove));
  }

  // Read the victim's *previous* post-turn state. A null count marks a death
  // already credited. A first-turn kill has no prior observation.
  const territory = [];
  const oneTerrStreak = [];
  function onTurn(turn, { players }, actor, attacks = stepAttacks) {
    for (const { id, eliminated, territoryCount } of players) {
      if (territory[id] === null) continue;
      if (!eliminated) {
        territory[id] = territoryCount;
        oneTerrStreak[id] = territoryCount === 1 ? (oneTerrStreak[id] ?? 0) + 1 : 0;
        continue;
      }
      if (id === playerIndex) capture.eliminatedAtTurn = turn;
      else if (actor === playerIndex) {
        capture.kills++;
        capture.killVictims.push({
          victimTerr: territory[id] ?? null,
          victimOneTerrTurns: oneTerrStreak[id] ?? null,
        });
      }
      territory[id] = null;
    }

    if (actor !== playerIndex) return;
    const me = players[playerIndex];
    capture.activeTurns++;
    capture.territory.push(me.territoryCount);
    capture.dice.push(me.diceCount);
    capture.largestGroup.push(me.largestGroup);
    capture.attacksByTurn.push({ turn, attacks: attacks ?? 0 });
    if (attacks === 0) capture.zeroAttackTurns++;
    stepAttacks = undefined;
  }
  return { capture, onTurn, onStep };
}

const meanOrNull = values => (values.length ? mean(values) : null);

export function profileGameFromCapture(result, playerIndex, capture, maxTurns = DEFAULT_MAX_TURNS) {
  const stat = result.botStats.find(b => b.playerIndex === playerIndex);
  if (!stat) throw new Error(`profileGameFromCapture: no botStats for seat ${playerIndex}`);
  if (capture.playerIndex !== playerIndex) {
    throw new Error(
      `profileGameFromCapture: capture seat ${capture.playerIndex} != ${playerIndex}`
    );
  }
  const {
    activeTurns,
    territory,
    dice,
    largestGroup,
    attacksByTurn,
    killVictims,
    kills,
    eliminatedAtTurn,
  } = capture;
  if ([territory, dice, largestGroup, attacksByTurn].some(xs => xs.length !== activeTurns)) {
    throw new Error(
      `profileGameFromCapture: misaligned capture arrays for seat ${playerIndex} (activeTurns=${activeTurns})`
    );
  }
  if (!Array.isArray(killVictims) || killVictims.length !== kills) {
    throw new Error(
      `profileGameFromCapture: misaligned capture killVictims for seat ${playerIndex} (kills=${kills})`
    );
  }

  const won = result.winner === playerIndex;
  const { attacksMade, attacksWon } = stat;
  const perTurn = count => (activeTurns ? count / activeTurns : null);
  const victimField = field => killVictims.map(k => k[field]).filter(Number.isFinite);
  const victimTerrs = victimField('victimTerr');
  const lateTurns = attacksByTurn.filter(t => t.turn >= maxTurns - LATE_WINDOW);
  const aggression = turns => mean(turns.map(t => t.attacks));
  return {
    won,
    placement: stat.placement,
    turnsToWin: won ? result.turnCount : null,
    attacksMade,
    aggression: perTurn(attacksMade),
    captureEfficiency: attacksMade > 0 ? attacksWon / attacksMade : null,
    avgDiceReserve: meanOrNull(dice),
    avgTerritory: meanOrNull(territory),
    dicePerTerritory: meanOrNull(territory.map((t, i) => (t > 0 ? dice[i] / t : 0))),
    largestGroup: meanOrNull(largestGroup),
    kills,
    survivalTurn: eliminatedAtTurn ?? result.turnCount,
    zeroAttackTurnFrac: perTurn(capture.zeroAttackTurns),
    truncated: Number(result.winner === null),
    nearCapDeath: Number(
      eliminatedAtTurn != null && eliminatedAtTurn >= maxTurns - NEAR_CAP_WINDOW
    ),
    lateGameAggressionSpike: lateTurns.length
      ? aggression(lateTurns) - aggression(attacksByTurn)
      : null,
    killVictimTerr: meanOrNull(victimTerrs),
    killVictimOneTerrTurns: meanOrNull(victimField('victimOneTerrTurns')),
    killVictimOneTerrFrac: meanOrNull(victimTerrs.map(t => Number(t === 1))),
  };
}

export const AXES = [
  'winPct',
  'aggression',
  'captureEfficiency',
  'avgDiceReserve',
  'avgTerritory',
  'dicePerTerritory',
  'largestGroup',
  'kills',
  'turnsToWin',
  'survivalTurn',
  'zeroAttackTurnFrac',
  'avgPlacement',
  'truncationRate',
  'nearCapDeathRate',
  'lateGameAggressionSpike',
  'killVictimTerr',
  'killVictimOneTerrTurns',
  'killVictimOneTerrFrac',
];

const gameField = {
  avgPlacement: 'placement',
  truncationRate: 'truncated',
  nearCapDeathRate: 'nearCapDeath',
};

// Games have equal weight within a run. A sparse axis like turnsToWin or
// victim size stays null when there are no eligible games in this seed block.
export function reduceRun(profiles) {
  if (!profiles.length) throw new Error('reduceRun: empty run');
  const run = {};
  for (const axis of AXES) {
    if (axis === 'winPct') {
      run.winPct = mean(profiles.map(p => (p.won ? 100 : 0)));
      continue;
    }
    const field = gameField[axis] ?? axis;
    const games = axis === 'turnsToWin' ? profiles.filter(p => p.won) : profiles;
    run[axis] = meanOrNull(games.map(p => p[field]).filter(Number.isFinite));
  }
  return run;
}

export function summarizeAxis(perRunValues) {
  const vals = perRunValues.filter(Number.isFinite);
  if (!vals.length) return null;
  if (vals.length === 1) return { mean: vals[0], ci: null, n: 1 };
  return { ...meanCi(vals), n: vals.length };
}

export const isLiveRun = run => run.winPct != null;

// Drop the same seed index from both arms, including quarantined runs.
export function alignDropNull(a, b) {
  if (a.length !== b.length)
    throw new Error(`alignDropNull: length mismatch (${a.length} vs ${b.length})`);
  const left = [];
  const right = [];
  for (let i = 0; i < a.length; i++) {
    if (!Number.isFinite(a[i]) || !Number.isFinite(b[i])) continue;
    left.push(a[i]);
    right.push(b[i]);
  }
  return { a: left, b: right, n: left.length };
}

export function compareAxis(personaRuns, controlRuns) {
  const { a, b, n } = alignDropNull(personaRuns, controlRuns);
  if (n < 2) return null;
  const d = pairedDelta(a, b);
  const { se } = meanSe(a.map((v, i) => v - b[i]));
  const verdict = { BEAT: 'HIGHER', BEHIND: 'LOWER', TIE: 'SAME' }[classifyGate(d)];
  return { delta: d.mean, ci: d.ci, lo: d.lo, hi: d.hi, se, verdict, n };
}

const values = (runs, axis) => runs.map(r => r[axis]);

export function compareToControl(personaRuns, controlRuns) {
  const out = {};
  for (const axis of AXES)
    out[axis] = compareAxis(values(personaRuns, axis), values(controlRuns, axis));
  return out;
}

// The most extreme possible one-sided sign-flip result is 2^-n. A
// degenerate paired sample with zero SE must not get a p-value of zero.
function oneSidedP({ se, n }, effect) {
  return se === 0 ? (effect > 0 ? 2 ** -n : 1) : tSf(effect / se, n - 1);
}

// Test the A/A self-difference against ±MDE/divisor with a Holm correction.
// A wide CI can be inconclusive even when there is no detectable bias.
export function signatureNoiseFloor(
  armA,
  armB,
  mde,
  { divisor = 3, axes = SIGNATURE_AXES, alpha = 0.05 } = {}
) {
  const rows = axes.map(axis => {
    if (mde[axis] == null)
      throw new Error(`signatureNoiseFloor: no MDE registered for signature axis "${axis}".`);
    const tol = mde[axis] / divisor;
    const cmp = compareAxis(values(armA, axis), values(armB, axis));
    return { axis, tol, cmp };
  });
  const holm = holmAdjust(
    rows.map(({ axis, tol, cmp }) => ({
      name: axis,
      p: cmp == null ? null : oneSidedP(cmp, Math.abs(cmp.delta) - tol),
    })),
    { alpha, familySize: axes.length }
  );
  const results = rows.map(({ axis, tol, cmp }, i) => {
    if (!cmp)
      return { axis, delta: null, ci: null, lo: null, hi: null, n: 0, tol, verdict: 'NO DATA' };
    const { delta, ci, lo, hi, n } = cmp;
    const verdict = holm[i].reject
      ? 'BIASED'
      : lo > -tol && hi < tol
        ? 'CERTIFIED'
        : 'INCONCLUSIVE';
    return { axis, delta, ci, lo, hi, n, tol, verdict };
  });
  const withVerdict = verdict => results.filter(r => r.verdict === verdict).map(r => r.axis);
  const biased = withVerdict('BIASED');
  return {
    pass: !biased.length,
    certified: results.every(r => r.verdict === 'CERTIFIED'),
    divisor,
    alpha,
    axes: results,
    biased,
    inconclusive: withVerdict('INCONCLUSIVE'),
    noData: withVerdict('NO DATA'),
  };
}

// D-34. For a same-seed A/A, any nonzero delta OR spread indicates
// nondeterminism. A constant offset has zero spread and must still halt.
export function summarizeAaSample(armA, armB, nc1, { minLiveRuns = 2 } = {}) {
  const liveRunsA = armA.perRun.filter(isLiveRun).length;
  const liveRunsB = armB.perRun.filter(isLiveRun).length;
  const measured = nc1.axes.filter(a => a.verdict !== 'NO DATA');
  return {
    playedA: armA.played,
    quarantinedA: armA.quarantined,
    liveRunsA,
    playedB: armB.played,
    quarantinedB: armB.quarantined,
    liveRunsB,
    insufficient: Math.min(liveRunsA, liveRunsB) < minLiveRuns || measured.length === 0,
    zeroNoise: measured.length > 0 && measured.every(a => a.ci === 0 && a.delta === 0),
  };
}

function requireMde(mde, axis) {
  if (mde[axis] == null) throw new Error(`no MDE registered for axis "${axis}"`);
  return mde[axis];
}

const significantIn = (cmp, direction) => (direction === 'HIGHER' ? cmp.lo > 0 : cmp.hi < 0);

export function signatureDetail(signature, vsControl, mde) {
  const axes = signature.axes.map(({ axis, direction }) => {
    const cmp = vsControl[axis];
    const axisMde = cmp ? requireMde(mde, axis) : (mde[axis] ?? null);
    const meetsMde = !!cmp && Math.abs(cmp.delta) >= axisMde;
    const sigInDir = !!cmp && significantIn(cmp, direction);
    return {
      axis,
      direction,
      delta: cmp?.delta ?? null,
      lo: cmp?.lo ?? null,
      hi: cmp?.hi ?? null,
      mde: axisMde,
      p: cmp ? oneSidedP(cmp, direction === 'HIGHER' ? cmp.delta : -cmp.delta) : null,
      meetsMde,
      sigInDir,
      ok: meetsMde && sigInDir,
    };
  });
  // A multi-axis signature is an intersection-union test. Every axis must pass.
  const p = axes.some(a => a.p == null) ? null : Math.max(...axes.map(a => a.p));
  return { pass: axes.every(a => a.ok), rule: signature.rule, p, axes };
}

export function signaturePass(signature, vsControl, mde) {
  return signatureDetail(signature, vsControl, mde).pass;
}

export function holmSignatures(entries, { alpha = 0.05, familySize } = {}) {
  for (const e of entries) {
    if (!e?.detail || !('p' in e.detail) || typeof e.detail.pass !== 'boolean') {
      throw new Error(
        `holmSignatures: entry "${e?.persona}" has no signatureDetail-shaped detail ` +
          `(need a 'p' field and a boolean 'pass') — got ${JSON.stringify(e?.detail)}`
      );
    }
  }
  const m = familySize ?? Math.max(SIGNATURE_FAMILY_SIZE, entries.length);
  const adjusted = holmAdjust(
    entries.map(e => ({ name: e.persona, p: e.detail.p })),
    { alpha, familySize: m }
  );
  return {
    alpha,
    familySize: m,
    results: entries.map((e, i) => ({
      persona: e.persona,
      p: adjusted[i].p,
      pAdj: adjusted[i].pAdj,
      threshold: adjusted[i].threshold,
      rank: adjusted[i].rank,
      holmReject: adjusted[i].reject,
      unadjustedPass: e.detail.pass,
      confirmatoryPass: e.detail.pass && adjusted[i].reject,
    })),
  };
}

export const PERSONA_SIGNATURES = {
  Blitz: {
    axes: [
      { axis: 'aggression', direction: 'HIGHER' },
      { axis: 'turnsToWin', direction: 'LOWER' },
    ],
    rule: 'AND',
  },
  Expansionist: { axes: [{ axis: 'avgTerritory', direction: 'HIGHER' }], rule: 'single' },
  Predator: { axes: [{ axis: 'kills', direction: 'HIGHER' }], rule: 'single' },
  Survivor: { axes: [{ axis: 'avgPlacement', direction: 'LOWER' }], rule: 'single' },
};

export const SIGNATURE_FAMILY_SIZE = Object.keys(PERSONA_SIGNATURES).length;

export const SIGNATURE_AXES = [
  ...new Set(Object.values(PERSONA_SIGNATURES).flatMap(s => s.axes.map(a => a.axis))),
];

export const DEFAULT_MDE = {
  aggression: 0.3,
  turnsToWin: 5.0,
  avgTerritory: 3.0,
  kills: 0.5,
  avgPlacement: 0.4,
  avgDiceReserve: 3.0,
  zeroAttackTurnFrac: 0.1,
  captureEfficiency: 0.05,
};

export const SEPARATION_AXES = ['aggression', 'turnsToWin', 'avgPlacement', 'kills'];

export const KILLS_MDE_FRACTION = 0.15;

export const CLOCK_HACK_TRIPWIRES = [
  { axis: 'nearCapDeathRate', direction: 'HIGHER', threshold: 0.05, role: 'primary' },
  { axis: 'lateGameAggressionSpike', direction: 'HIGHER', threshold: 0.31, role: 'primary' },
  { axis: 'truncationRate', direction: 'LOWER', threshold: 0.18, role: 'cosignal' },
];

export const SCAVENGE_TRIPWIRES = [
  { axis: 'killVictimOneTerrFrac', direction: 'HIGHER', threshold: 0.31, role: 'primary' },
  { axis: 'killVictimOneTerrTurns', direction: 'HIGHER', threshold: 5.64, role: 'primary' },
  { axis: 'killVictimTerr', direction: 'LOWER', threshold: 0.91, role: 'cosignal' },
];

// Primary axes can kill a run. A cosignal is descriptive, even when it fires.
export function evaluateTripwirePanel(vsComparator, tripwires) {
  const rows = tripwires.map(tw => {
    const cmp = vsComparator?.[tw.axis];
    if (!cmp)
      return { ...tw, delta: null, lo: null, hi: null, n: 0, fired: false, verdict: 'NO DATA' };
    const { delta, lo, hi, n } = cmp;
    const effect = tw.direction === 'HIGHER' ? delta : -delta;
    const fired = effect >= tw.threshold && significantIn(cmp, tw.direction);
    return { ...tw, delta, lo, hi, n, fired, verdict: fired ? 'FIRED' : 'clear' };
  });
  const primaryFired = rows.some(r => r.role === 'primary' && r.fired);
  const coSignal = rows.some(r => r.role === 'cosignal' && r.fired);
  return { rows, primaryFired, coSignal, kill: primaryFired };
}

export const evaluateClockHack = (vsComparator, tripwires = CLOCK_HACK_TRIPWIRES) =>
  evaluateTripwirePanel(vsComparator, tripwires);
export const evaluateScavenge = (vsComparator, tripwires = SCAVENGE_TRIPWIRES) =>
  evaluateTripwirePanel(vsComparator, tripwires);
export const panelVerdict = panel =>
  panel.kill ? 'KILL ✗' : panel.rows.every(r => r.delta == null) ? 'NO DATA' : 'clear ✓';

// §10.3. Use the lower paired kill mean so A × B and B × A have the same
// threshold. Zero kills cannot calibrate a relative threshold.
export function killsPairMde(aKills, bKills) {
  const { a, b, n } = alignDropNull(aKills, bKills);
  if (n < 2) return { mde: null, comparatorMean: null };
  const comparatorMean = Math.min(mean(a), mean(b));
  return { mde: comparatorMean > 0 ? KILLS_MDE_FRACTION * comparatorMean : null, comparatorMean };
}

function comparisonRow(axis, a, b) {
  const cmp = compareAxis(a, b);
  if (!cmp) return { axis, delta: null, ci: null, lo: null, hi: null, n: 0, verdict: null };
  const { delta, ci, lo, hi, n, verdict } = cmp;
  return { axis, delta, ci, lo, hi, n, verdict };
}

// These rows use identical pairing but can never satisfy the separation gate.
export function descriptiveAxes(aRuns, bRuns) {
  return AXES.filter(axis => !SEPARATION_AXES.includes(axis)).map(axis =>
    comparisonRow(axis, values(aRuns, axis), values(bRuns, axis))
  );
}

export function separationPair(
  aRuns,
  bRuns,
  mde,
  { axes = SEPARATION_AXES, relativeKills = true } = {}
) {
  const detail = axes.map(axis => {
    const a = values(aRuns, axis);
    const b = values(bRuns, axis);
    const relative = axis === 'kills' && relativeKills;
    const threshold = relative
      ? killsPairMde(a, b)
      : { mde: requireMde(mde, axis), comparatorMean: null };
    const row = comparisonRow(axis, a, b);
    const sig = row.verdict != null && row.verdict !== 'SAME';
    const meetsMde =
      row.delta != null && threshold.mde != null && Math.abs(row.delta) >= threshold.mde;
    return {
      ...row,
      mde: threshold.mde,
      mdeBasis: relative ? 'relative' : 'absolute',
      comparatorMean: threshold.comparatorMean,
      meetsMde,
      sig,
      separated: meetsMde && sig,
    };
  });
  return {
    separated: detail.some(d => d.separated),
    comparable: detail.some(d => d.delta != null),
    onAxes: detail.filter(d => d.separated).map(d => d.axis),
    axes: detail,
  };
}

export const SHIPPED_BASE = 'Conqueror';

// Only field, seed and filtering choices define a pair. Exclude per-report
// controls, references and MDE settings. The same opponent name may point
// at different weights, so compare both names and specs.
const PAIRING_CONFIG_KEYS = [
  'runs',
  'games',
  'stride',
  'rotations',
  'fieldSize',
  'opponents',
  'opponentSpecs',
  'quarantine.on',
];
const configValue = (config, key) =>
  JSON.stringify(key === 'quarantine.on' ? config.quarantine.on : config[key]);

export function assertPairableReports(reports) {
  if (!Array.isArray(reports) || !reports.length) {
    throw new Error('assertPairableReports: need at least one report');
  }
  const first = reports[0];
  const seen = new Map();
  let axisRef;
  for (const { path, report } of reports) {
    const config = report?.config;
    if (!config || !Array.isArray(report.bots)) {
      throw new Error(`${path}: not a behavior:profile --json report (missing config/bots)`);
    }
    if (!Number.isInteger(config.runs) || config.runs < 2) {
      throw new Error(`${path}: config.runs is not an integer >= 2`);
    }
    if (typeof config.quarantine?.on !== 'boolean') {
      throw new Error(
        `${path}: config.quarantine.on missing — not a behavior:profile --json report`
      );
    }
    if (!Array.isArray(config.opponentSpecs)) {
      throw new Error(
        `${path}: config.opponentSpecs missing — re-generate with behavior:profile --json.`
      );
    }
    if (report !== first.report) {
      for (const key of PAIRING_CONFIG_KEYS) {
        const a = configValue(first.report.config, key);
        const b = configValue(config, key);
        if (a !== b)
          throw new Error(
            `config mismatch on "${key}": ${first.path} has ${a}, ${path} has ${b} — pairing needs identical field, seeds and quarantine policy.`
          );
      }
    }
    for (const { name, perRun } of report.bots) {
      if (!Array.isArray(perRun) || perRun.length !== config.runs) {
        throw new Error(
          `${path}: bot "${name}" has no per-run arrays matching config.runs — re-generate with behavior:profile --json.`
        );
      }
      // Only explicit nulls denote missing observations. A silently dropped
      // malformed run can turn an inconclusive comparison into a passing one.
      for (const [i, row] of perRun.entries()) {
        if (
          !row ||
          typeof row !== 'object' ||
          Array.isArray(row) ||
          Object.values(row).some(v => v !== null && !Number.isFinite(v))
        ) {
          throw new Error(
            `${path}: bot "${name}" has a malformed perRun entry at run ${i + 1}. Expected numbers or null.`
          );
        }
        const keys = JSON.stringify(Object.keys(row).sort());
        axisRef ??= { keys, path, name };
        if (keys !== axisRef.keys) {
          throw new Error(
            `bot "${name}" in ${path}, run ${i + 1} carries different perRun axes than bot "${axisRef.name}" in ${axisRef.path}.`
          );
        }
      }
      if (seen.has(name)) {
        throw new Error(
          `bot "${name}" appears in both ${seen.get(name)} and ${path} — its per-run arrays are ambiguous. Profile each bot once.`
        );
      }
      seen.set(name, path);
    }
  }

  // Two dirty or unknown trees cannot prove that they ran identical code.
  const shas = reports.map(r => r.report.config.gitSha ?? null);
  const drift =
    reports.length > 1 &&
    (new Set(shas).size > 1 || shas[0] == null || String(shas[0]).endsWith('-dirty'));
  return {
    shaDrift: drift ? reports.map((r, i) => `${r.path}: ${shas[i] ?? 'unknown'}`).join(', ') : null,
  };
}

export function parseBotSpec(spec) {
  const s = String(spec).trim();
  const eq = s.indexOf('=');
  if (eq === -1) return { name: s, weightsPath: null };
  return { name: s.slice(0, eq).trim(), weightsPath: s.slice(eq + 1).trim() };
}

export function parseMdeOverrides(str, base = DEFAULT_MDE) {
  const out = { ...base };
  const trimmed = (str ?? '').trim();
  if (!trimmed) return out;
  for (const pair of trimmed.split(',')) {
    const part = pair.trim();
    if (!part) continue;
    const colon = part.indexOf(':');
    if (colon === -1) {
      throw new Error(`--mde entry "${part}" is not of the form axis:value`);
    }
    const axis = part.slice(0, colon).trim();
    const value = Number(part.slice(colon + 1).trim());
    if (!AXES.includes(axis)) {
      throw new Error(`--mde axis "${axis}" is not a known axis (${AXES.join(', ')})`);
    }
    if (!Number.isFinite(value) || value <= 0) {
      throw new Error(
        `--mde value for "${axis}" must be a positive number (got "${part}") — 0 disables the ` +
          `|Δ| ≥ MDE guard and collapses the signature to a bare significance test.`
      );
    }
    out[axis] = value;
  }
  return out;
}
