// A bot can forfeit every turn yet still finish a match. Report unreliable
// standings separately so callers can distinguish errors from losses.
export const ERROR_FRACTION_THRESHOLD = 0.5;

// Match failures are distinct from bot errors. Count attempts even when
// every match failed, or a bad field can run forever without producing data.
export function shouldAbort(failed, attempts) {
  return attempts >= 5 && failed * 2 > attempts;
}

/**
 * @typedef {Object} BotErrorTotals
 * @property {string} name
 * @property {number} errors
 * @property {number} [turns]
 * @property {number} [attacks] - Applied attacks, including lost battles.
 * @property {number} [invalidMoves]
 * @property {number} [maxMovesHit] - Reaching the cap alone is not a bot error.
 * @typedef {BotErrorTotals & {errorFraction: number}} FlaggedBot
 */

/**
 * Flag error rates strictly above the threshold. A bot with no attacks and
 * only errors or invalid moves gets a rate of one. A clean pass stays valid.
 * @param {BotErrorTotals[]} totals
 * @returns {FlaggedBot[]}
 */
export function reportBotErrors(totals, options = {}) {
  const { threshold = ERROR_FRACTION_THRESHOLD, label = '[Arena]', warn = console.warn } = options;

  const flagged = [];
  for (const t of totals) {
    const errors = t.errors || 0;
    const turns = t.turns || 0;
    const attacks = t.attacks || 0;
    const invalidMoves = t.invalidMoves || 0;

    let errorFraction;
    if (attacks === 0) {
      if (errors === 0 && invalidMoves === 0) continue;
      errorFraction = 1;
    } else {
      errorFraction = turns > 0 ? errors / turns : 0;
    }
    if (errorFraction > threshold) {
      flagged.push({ ...t, errors, turns, attacks, invalidMoves, errorFraction });
    }
  }

  flagged.sort((a, b) => b.errorFraction - a.errorFraction);

  for (const f of flagged) {
    const pct = (f.errorFraction * 100).toFixed(1);
    warn(
      `${label} bot "${f.name}": errored on ${f.errors} of ${f.turns} turn(s) and attempted ` +
        `${f.invalidMoves} invalid move(s), vs ${f.attacks} attack(s) landed (error fraction ` +
        `${pct}%). Its win% / ELO is NOT a meaningful measurement. This looks like a broken ` +
        `or mis-registered bot, not legitimate losing.`
    );
  }

  return flagged;
}
