// Version the board identity, local records and replay seed together.
export const DAILY_VERSION = 1;

const DAILY_ID_PREFIX = `daily-v${DAILY_VERSION}-`;
export const DAILY_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function dailyDate(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

export function dailyIdForDate(date) {
  return `${DAILY_ID_PREFIX}${date}`;
}

export function isDailyId(id) {
  return (
    typeof id === 'string' &&
    id.startsWith(DAILY_ID_PREFIX) &&
    DAILY_DATE_PATTERN.test(id.slice(DAILY_ID_PREFIX.length))
  );
}

export function createDailyChallenge(date = dailyDate()) {
  // Round-trip the date to reject rollovers such as February 30.
  const utcMidnight = Date.parse(`${date}T00:00:00Z`);
  if (
    !DAILY_DATE_PATTERN.test(date) ||
    !Number.isFinite(utcMidnight) ||
    dailyDate(new Date(utcMidnight)) !== date
  ) {
    throw new Error('Daily Conquest requires a valid YYYY-MM-DD date.');
  }
  const id = dailyIdForDate(date);
  // FNV-1a: a stable unsigned seed, independent of the browser's time zone.
  let seed = 2166136261;
  for (const char of id) seed = Math.imul(seed ^ char.charCodeAt(0), 16777619) >>> 0;
  return {
    id,
    date,
    seed,
    playerCount: 4,
    mapSize: 'small',
    difficulty: 'standard',
    luck: 0,
    spectator: false,
    aiAssignments: [null, 'ai_default', 'ai_default', 'ai_default'],
  };
}

export function formatDailyDate(date) {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}
