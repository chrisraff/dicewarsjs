import { DAILY_VERSION, dailyDate, dailyIdForDate, isDailyId } from '../game/dailyChallenge.js';
import { isPlainObject } from '../game/dailySubmission.js';

export const DAILY_STORAGE_KEY = `dicewars_daily_v${DAILY_VERSION}`;
const MAX_RECORDS = 30;

/**
 * @typedef {Object} DailyOfficial
 * @property {boolean} won
 * @property {boolean} [drew] - Turn-cap draw. Older records lack this field.
 * @property {number} turns
 * @property {number} attacks
 * @property {number} captures
 * @property {string} at - ISO timestamp.
 * @property {{name: string, rank: number | null} | null} submission
 * @typedef {{official: DailyOfficial | null, practice: number}} DailyRecord
 */

function isCount(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

/** Coerce a caller-supplied tally into something a read-back will accept. */
function toCount(value) {
  return isCount(value) ? value : Math.max(0, Math.trunc(Number(value)) || 0);
}

function isValidSubmission(value) {
  return (
    value === null ||
    (isPlainObject(value) &&
      typeof value.name === 'string' &&
      value.name.length > 0 &&
      (value.rank === null || isCount(value.rank)))
  );
}

function isValidOfficial(value) {
  return (
    value === null ||
    (isPlainObject(value) &&
      typeof value.won === 'boolean' &&
      (value.drew === undefined || typeof value.drew === 'boolean') &&
      isCount(value.turns) &&
      isCount(value.attacks) &&
      isCount(value.captures) &&
      value.captures <= value.attacks &&
      typeof value.at === 'string' &&
      value.at.length > 0 &&
      isValidSubmission(value.submission))
  );
}

function isValidRecord(value) {
  return (
    isPlainObject(value) &&
    isCount(value.practice) &&
    isValidOfficial(value.official ?? null) &&
    // A record with neither an official result nor a practice run is noise.
    (value.official != null || value.practice > 0)
  );
}

// Bad data is recoverable. Let storage errors reach the caller so the UI can
// distinguish a blocked store from an empty history.
function loadRecords(storage) {
  const raw = storage.getItem(DAILY_STORAGE_KEY);
  if (!raw) return {};

  let value;
  try {
    value = JSON.parse(raw);
  } catch (err) {
    console.warn('[Daily Conquest] Discarding unreadable personal results:', err);
    return {};
  }
  if (!isPlainObject(value)) {
    console.warn('[Daily Conquest] Discarding personal results stored in an unexpected shape.');
    return {};
  }

  let dropped = false;
  for (const [id, record] of Object.entries(value)) {
    if (!isDailyId(id) || !isValidRecord(record)) {
      delete value[id];
      dropped = true;
    } else if (record.official) {
      // Older builds cached entire replays. Submissions use the live replay.
      delete record.official.replay;
    }
  }
  if (dropped)
    console.warn('[Daily Conquest] Dropped personal result entries that failed validation.');
  return value;
}

// Re-read before every write. Another tab may already have scored this board.
// The caller uses wrote to decide whether its own attempt counted.
function mutate(id, storage, update) {
  try {
    const target = storage ?? localStorage;
    const records = loadRecords(target);
    const existing = records[id] ?? null;
    const next = update(existing);
    if (!next || next === existing) {
      return { record: existing, available: true, streak: computeStreak(records), wrote: false };
    }
    records[id] = next;
    const kept = Object.fromEntries(
      Object.entries(records)
        .sort(([a], [b]) => b.localeCompare(a))
        .slice(0, MAX_RECORDS)
    );
    target.setItem(DAILY_STORAGE_KEY, JSON.stringify(kept));
    return { record: next, available: true, streak: computeStreak(kept), wrote: true };
  } catch (err) {
    console.warn('[Daily Conquest] Could not save personal result:', err);
    return { record: null, available: false, streak: 0, wrote: false };
  }
}

export function readDailyRecord(id, storage) {
  try {
    const records = loadRecords(storage ?? localStorage);
    return { record: records[id] ?? null, available: true, streak: computeStreak(records) };
  } catch (err) {
    console.warn('[Daily Conquest] Could not read personal results:', err);
    return { record: null, available: false, streak: 0 };
  }
}

// The first completed attempt, including elimination or a draw, is final.
export function saveDailyOfficial(id, { won, drew = false, turns, attacks, captures }, storage) {
  return mutate(id, storage, existing => {
    if (existing?.official) return existing;
    const attackCount = toCount(attacks);
    return {
      official: {
        won: !!won,
        // A win is never a draw, whatever the caller said.
        drew: !won && !!drew,
        turns: toCount(turns),
        attacks: attackCount,
        captures: Math.min(toCount(captures), attackCount),
        at: new Date().toISOString(),
        submission: null,
      },
      practice: existing?.practice ?? 0,
    };
  });
}

export function recordDailyPractice(id, storage) {
  return mutate(id, storage, existing => ({
    official: existing?.official ?? null,
    practice: (existing?.practice ?? 0) + 1,
  }));
}

export function saveDailySubmission(id, { name, rank }, storage) {
  return mutate(id, storage, existing => {
    if (!existing?.official) return existing;
    return {
      ...existing,
      official: {
        ...existing.official,
        submission: { name: String(name), rank: isCount(rank) ? rank : null },
      },
    };
  });
}

function previousDate(date) {
  return dailyDate(new Date(Date.parse(`${date}T00:00:00Z`) - 86400000));
}

/** An unplayed today does not break yesterday's streak. Only scored attempts count. */
export function computeStreak(records, today = dailyDate()) {
  if (!records || !isDailyId(dailyIdForDate(today))) return 0;
  function played(date) {
    const id = dailyIdForDate(date);
    return Object.hasOwn(records, id) && records[id]?.official;
  }
  let cursor = played(today) ? today : previousDate(today);
  let streak = 0;
  while (played(cursor)) {
    streak++;
    cursor = previousDate(cursor);
  }
  return streak;
}
