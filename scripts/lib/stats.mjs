// 95% Student t cutoffs by degrees of freedom: [two-sided, one-sided].
// Larger samples retain the normal approximation. Use tSf for arbitrary tails.
const T95 = [
  null,
  [12.706, 6.314],
  [4.303, 2.92],
  [3.182, 2.353],
  [2.776, 2.132],
  [2.571, 2.015],
  [2.447, 1.943],
  [2.365, 1.895],
  [2.306, 1.86],
  [2.262, 1.833],
  [2.228, 1.812],
  [2.201, 1.796],
  [2.179, 1.782],
  [2.16, 1.771],
  [2.145, 1.761],
  [2.131, 1.753],
  [2.12, 1.746],
  [2.11, 1.74],
  [2.101, 1.734],
  [2.093, 1.729],
  [2.086, 1.725],
  [2.08, 1.721],
  [2.074, 1.717],
  [2.069, 1.714],
  [2.064, 1.711],
  [2.06, 1.708],
  [2.056, 1.706],
  [2.052, 1.703],
  [2.048, 1.701],
  [2.045, 1.699],
  [2.042, 1.697],
];
export const tCrit = df => T95[df]?.[0] ?? 1.96;
export const tCritOneSided = df => T95[df]?.[1] ?? 1.645;

// Normal approximation for the two-sided placement sign test used by
// _tune and _baseline. The caller excludes ties from both counts.
export function signTest(wins, losses) {
  const n = wins + losses;
  if (!n) return { z: 0, p: 1 };
  const z = (wins - n / 2) / Math.sqrt(n / 4);
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989422804014337 * Math.exp(-(z * z) / 2);
  const tail =
    d *
    t *
    (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return { z, p: 2 * tail };
}

export const mean = values => values.reduce((a, b) => a + b, 0) / values.length;

// Each independent run contributes one observation.
export function meanSe(values) {
  const n = values.length;
  const m = mean(values);
  const variance = values.reduce((a, b) => a + (b - m) ** 2, 0) / (n - 1);
  return { mean: m, se: Math.sqrt(variance) / Math.sqrt(n), n };
}

// Report the half-width of the two-sided 95% interval.
export function meanCi(values) {
  const { mean: m, se, n } = meanSe(values);
  return { mean: m, ci: tCrit(n - 1) * se };
}

// Holm thresholds vary by rank, so use full Student t tails for those tests.
// See EVAL_HARNESS §3.3 and the SciPy reference values in stats.test.js.
// Lanczos approximation coefficients (g = 7, n = 9) for lnGamma.
const LANCZOS = [
  0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313,
  -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6,
  1.5056327351493116e-7,
];

/** Natural log of the gamma function (Lanczos; |error| < 1e-13 on the domain used here). */
function lnGamma(x) {
  if (x < 0.5) {
    // Reflection formula keeps the approximation on its accurate half-line.
    return Math.log(Math.PI / Math.sin(Math.PI * x)) - lnGamma(1 - x);
  }
  const z = x - 1;
  let acc = LANCZOS[0];
  for (let i = 1; i < LANCZOS.length; i++) acc += LANCZOS[i] / (z + i);
  const t = z + 7.5;
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(acc);
}

/** Continued fraction for the regularized incomplete beta (modified Lentz). */
function betacf(x, a, b) {
  const nonzero = value => (Math.abs(value) < 1e-300 ? 1e-300 : value);
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 / nonzero(1 - (qab * x) / qap);
  let h = d;
  for (let m = 1; m <= 300; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 / nonzero(1 + aa * d);
    c = nonzero(1 + aa / c);
    h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 / nonzero(1 + aa * d);
    c = nonzero(1 + aa / c);
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 3e-14) return h;
  }
  throw new Error(`betacf: no convergence (x=${x}, a=${a}, b=${b})`);
}

/** Regularized incomplete beta I_x(a, b), the CDF of the beta distribution. */
function regIncBeta(x, a, b) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const front = Math.exp(
    lnGamma(a + b) - lnGamma(a) - lnGamma(b) + a * Math.log(x) + b * Math.log(1 - x)
  );
  // Use the continued fraction on whichever side converges fast, mirror on the other.
  if (x < (a + 1) / (a + b + 2)) return (front * betacf(x, a, b)) / a;
  return 1 - (front * betacf(1 - x, b, a)) / b;
}

// One-sided p-value P(T ≥ t) at df degrees of freedom.
export function tSf(t, df) {
  if (!Number.isFinite(t)) throw new Error(`tSf: t must be finite (got ${t})`);
  if (!Number.isFinite(df) || df <= 0) {
    throw new Error(`tSf: df must be a positive finite number (got ${df})`);
  }
  // P(|T| ≥ |t|) = I_x(df/2, 1/2) with x = df/(df + t²); halve for one tail, mirror for t < 0.
  const halfTail = 0.5 * regIncBeta(df / (df + t * t), df / 2, 0.5);
  return t >= 0 ? halfTail : 1 - halfTail;
}

// Holm–Bonferroni step-down. Missing and unscored tests stay in the registered
// family. A larger family tightens every threshold. Keep results in input order.
export function holmAdjust(tests, { alpha = 0.05, familySize = tests.length } = {}) {
  if (!Array.isArray(tests) || tests.length === 0) {
    throw new Error('holmAdjust: tests must be a non-empty array');
  }
  const names = tests.map(t => t?.name);
  if (names.some(n => typeof n !== 'string' || n === '')) {
    throw new Error('holmAdjust: every test needs a non-empty string name');
  }
  if (new Set(names).size !== names.length) {
    throw new Error(`holmAdjust: duplicate test names in [${names.join(', ')}]`);
  }
  if (!Number.isFinite(alpha) || alpha <= 0 || alpha >= 1) {
    throw new Error(`holmAdjust: alpha must be in (0, 1) (got ${alpha})`);
  }
  if (!Number.isInteger(familySize) || familySize < tests.length) {
    throw new Error(
      `holmAdjust: familySize (${familySize}) must be an integer >= the ${tests.length} supplied ` +
        `test(s) — the registered family may exceed the tests run this session, never the reverse`
    );
  }
  const results = tests.map(({ name, p = null }) => {
    if (p !== null && (!Number.isFinite(p) || p < 0 || p > 1)) {
      throw new Error(`holmAdjust: test "${name}" has invalid p ${p} (need null or 0..1)`);
    }
    return { name, p, pAdj: null, threshold: null, rank: null, reject: false };
  });
  const scored = results.filter(t => t.p !== null).sort((x, y) => x.p - y.p);
  // The running maximum blocks every later rank after the first failure.
  let adjusted = 0;
  scored.forEach((test, i) => {
    const remaining = familySize - i;
    adjusted = Math.max(adjusted, Math.min(1, remaining * test.p));
    test.rank = i + 1;
    test.pAdj = adjusted;
    test.threshold = alpha / remaining;
    test.reject = adjusted <= alpha;
  });
  return results;
}
