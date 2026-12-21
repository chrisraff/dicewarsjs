import { existsSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

import { forward, argmax } from '../../src/ai/bcForward.js';

// Float32 reference vs JS accumulation. Check argmax separately, since a
// smaller difference can still flip the chosen move near a tie.
export const PARITY_TOL = 1e-3;

// Named releases use an explicit fixture path. Run exports are sibling pairs.
export function siblingFixturePath(weightsPath) {
  return weightsPath.replace(/\.weights\.js$/, '.fixture.json');
}

export function countParams(policy) {
  let n = 0;
  for (const head of Object.values(policy.layers)) {
    for (const layer of head) n += layer.w.length * layer.w[0].length + layer.b.length;
  }
  return n;
}

export function checkParity(policy, fixture, { tol = PARITY_TOL, label = 'policy' } = {}) {
  if (!fixture || !Array.isArray(fixture.cases) || fixture.cases.length === 0) {
    throw new Error(`parity fixture for ${label} has no cases — re-export with --fixture.`);
  }
  if (fixture.config && policy.config) {
    for (const k of [
      'maxAreas',
      'nodeFeatures',
      'playerFeatures',
      'boardFeatures',
      'edgeFeatures',
    ]) {
      if (fixture.config[k] !== policy.config[k]) {
        throw new Error(
          `parity FAIL for ${label}: config.${k} mismatch (fixture=${fixture.config[k]}, ` +
            `weights=${policy.config[k]}) — fixture and weights are from different models.`
        );
      }
    }
  }
  let maxErr = 0;
  for (let ci = 0; ci < fixture.cases.length; ci++) {
    const c = fixture.cases[ci];
    const { logits } = forward(policy, c);
    if (logits.length !== c.logits.length) {
      throw new Error(
        `parity FAIL for ${label} (case ${ci}): JS produced ${logits.length} logits, ` +
          `fixture has ${c.logits.length} — encoder/export edge-count mismatch.`
      );
    }
    for (let i = 0; i < logits.length; i++) {
      const err = Math.abs(logits[i] - c.logits[i]);
      // NaN would slip through a plain tolerance comparison.
      if (!Number.isFinite(err)) {
        throw new Error(
          `parity FAIL for ${label} (case ${ci}, edge ${i}): non-finite logit ` +
            `(JS=${logits[i]}, ref=${c.logits[i]}) — wrong dims or a mis-columned input.`
        );
      }
      maxErr = Math.max(maxErr, err);
    }
    if (argmax(logits) !== argmax(c.logits)) {
      throw new Error(
        `parity FAIL for ${label} (case ${ci}): JS argmax ${argmax(logits)} != ` +
          `Python argmax ${argmax(c.logits)} — the JS net would pick a different action.`
      );
    }
  }
  if (maxErr > tol) {
    throw new Error(
      `parity FAIL for ${label}: maxErr=${maxErr.toExponential(2)} > tol=${tol.toExponential(2)}`
    );
  }
  return maxErr;
}

export async function loadExportedPolicy({ weightsPath, fixturePath, tol = PARITY_TOL, label }) {
  const name = label ?? weightsPath;
  if (!existsSync(weightsPath)) {
    throw new Error(`weights not found: ${weightsPath}`);
  }
  const mod = await import(pathToFileURL(weightsPath).href);
  const policy = mod.BC_POLICY;
  if (!policy) {
    throw new Error(`${name} did not export BC_POLICY (got ${typeof policy}).`);
  }

  const fxPath = fixturePath ?? siblingFixturePath(weightsPath);
  if (!existsSync(fxPath)) {
    throw new Error(
      `parity fixture not found for ${name}: ${fxPath} — export weights with --fixture so the ` +
        `JS forward can be cross-checked before this net is trusted in the arena.`
    );
  }
  const fixture = JSON.parse(readFileSync(fxPath, 'utf8'));
  const parity = checkParity(policy, fixture, { tol, label: name });
  return { policy, parity, params: countParams(policy) };
}
