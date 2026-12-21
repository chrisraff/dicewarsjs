import {
  DAILY_STORAGE_KEY,
  computeStreak,
  readDailyRecord,
  recordDailyPractice,
  saveDailyOfficial,
  saveDailySubmission,
} from '../../src/store/dailyRecords.js';
import { dailyIdForDate } from '../../src/game/dailyChallenge.js';

const today = '2026-09-07';
const id = dailyIdForDate(today);
const yesterday = dailyIdForDate('2026-09-06');
const at = `${today}T12:00:00.000Z`;
const attempt = { won: true, turns: 9, attacks: 20, captures: 14 };
const official = { ...attempt, at, submission: null };
const record = { official, practice: 0 };
const post = { name: 'Ada', rank: 3 };

function memoryStorage(records) {
  let value = JSON.stringify(records);
  return {
    getItem: vi.fn(() => value),
    setItem: vi.fn((_, next) => {
      value = next;
    }),
    stored: () => JSON.parse(value),
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(at));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('scores once, even if another tab finishes with a better result', () => {
  const storage = memoryStorage({ [yesterday]: record });
  expect(readDailyRecord(id, storage).streak).toBe(1);
  const saved = saveDailyOfficial(id, { ...attempt, replay: {} }, storage);
  expect(saved).toEqual({
    record: { official: { ...official, drew: false }, practice: 0 },
    available: true,
    streak: 2,
    wrote: true,
  });
  expect(saveDailyOfficial(id, { ...attempt, turns: 2 }, storage)).toEqual({
    ...saved,
    wrote: false,
  });
  expect(DAILY_STORAGE_KEY).toBe('dicewars_daily_v1');
  expect(storage.setItem).toHaveBeenCalledExactlyOnceWith(DAILY_STORAGE_KEY, expect.any(String));
  expect(storage.stored()[id]).toEqual(saved.record);
  expect(readDailyRecord(id, storage).record).toEqual(saved.record);
});

it('accepts older records without a draw flag and removes cached replays on the next write', () => {
  const storage = memoryStorage({ [id]: { ...record, official: { ...official, replay: {} } } });
  expect(readDailyRecord(id, storage).record).toEqual(record);
  expect(storage.setItem).not.toHaveBeenCalled();
  expect(recordDailyPractice(id, storage)).toMatchObject({ wrote: true, streak: 1 });
  recordDailyPractice(id, storage);
  expect(storage.stored()[id]).toEqual({ official, practice: 2 });
});

it('keeps draws distinct from losses, and normalizes impossible counts and flags', () => {
  const storage = memoryStorage();
  saveDailyOfficial(id, { ...attempt, won: false, drew: true }, storage);
  expect(readDailyRecord(id, storage).record.official).toMatchObject({ won: false, drew: true });
  const win = saveDailyOfficial(
    yesterday,
    { ...attempt, drew: true, turns: -1, attacks: 3.5 },
    storage
  );
  expect(win.record.official).toMatchObject({
    won: true,
    drew: false,
    turns: 0,
    attacks: 3,
    captures: 3,
  });
});

it('attaches a leaderboard submission only to a scored result, preserving practice history', () => {
  const storage = memoryStorage();
  expect(saveDailySubmission(id, post, storage)).toMatchObject({ record: null, wrote: false });
  expect(storage.setItem).not.toHaveBeenCalled();
  expect(recordDailyPractice(id, storage).streak).toBe(0);
  expect(saveDailyOfficial(id, attempt, storage).record.practice).toBe(1);
  for (const submission of [post, { ...post, rank: null }]) {
    expect(saveDailySubmission(id, submission, storage).wrote).toBe(true);
    expect(readDailyRecord(id, storage).record.official.submission).toEqual(submission);
  }
});

it('retains the newest 30 boards by date even when an older attempt finishes last', () => {
  const history = {};
  for (let day = 1; day <= 31; day++) {
    history[dailyIdForDate(`2026-08-${String(day).padStart(2, '0')}`)] = record;
  }
  const storage = memoryStorage(history);
  const old = dailyIdForDate('2026-07-31');
  expect(saveDailyOfficial(old, attempt, storage).wrote).toBe(true);
  expect(Object.keys(storage.stored()).sort()).toEqual(Object.keys(history).slice(1));
});

it('counts consecutive official UTC dates back from today or yesterday, stopping at gaps', () => {
  const records = {
    [id]: record,
    [yesterday]: record,
    [dailyIdForDate('2026-09-05')]: { official: null, practice: 1 },
    [dailyIdForDate('2026-09-04')]: record,
  };
  expect(computeStreak(records, today)).toBe(2);
  expect(computeStreak(records, '2026-09-08')).toBe(2);
  expect(computeStreak(records, '2026-09-09')).toBe(0);
  expect(computeStreak(records, 'not-a-date')).toBe(0);
  expect(computeStreak(null)).toBe(0);
  const leap = { [dailyIdForDate('2024-02-29')]: record, [dailyIdForDate('2024-03-01')]: record };
  expect(computeStreak(leap, '2024-03-01')).toBe(2);
});

it('reports blocked storage and quota failures as unavailable and unwritten', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const denied = memoryStorage();
  denied.getItem.mockImplementation(() => {
    throw new Error('denied');
  });
  const unavailable = { record: null, available: false, streak: 0 };
  expect(readDailyRecord(id, denied)).toEqual(unavailable);
  expect(recordDailyPractice(id, denied)).toEqual({ ...unavailable, wrote: false });
  expect(saveDailySubmission(id, post, denied)).toEqual({ ...unavailable, wrote: false });
  const quota = memoryStorage();
  quota.setItem.mockImplementation(() => {
    throw new Error('quota');
  });
  expect(saveDailyOfficial(id, attempt, quota)).toEqual({ ...unavailable, wrote: false });
  expect(warn).toHaveBeenCalledTimes(4);
});

it('treats unreadable saved data as empty and lets the next save repair it', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  for (const raw of ['{broken', '[]', '"a string"', 'null', '17']) {
    const storage = memoryStorage();
    storage.setItem(DAILY_STORAGE_KEY, raw);
    expect(readDailyRecord(id, storage)).toEqual({ record: null, available: true, streak: 0 });
    const saved = saveDailyOfficial(id, attempt, storage);
    expect(saved.wrote).toBe(true);
    expect(storage.stored()).toEqual({ [id]: saved.record });
  }
  expect(warn).toHaveBeenCalled();
});

it('drops corrupt and foreign records individually, preserving valid neighbors', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const storage = memoryStorage({
    [yesterday]: record,
    'daily-v2-2026-09-07': record,
    'bad-id': record,
    [id]: { ...record, official: { ...official, turns: -1 } },
    [dailyIdForDate('2026-09-04')]: { official, practice: 1.5 },
    [dailyIdForDate('2026-09-03')]: { ...record, official: { ...official, captures: 99 } },
    [dailyIdForDate('2026-09-02')]: { official: null, practice: 0 },
    [dailyIdForDate('2026-09-01')]: null,
    [dailyIdForDate('2026-08-31')]: {
      ...record,
      official: { ...official, submission: { name: '' } },
    },
  });
  expect(readDailyRecord(id, storage).record).toBeNull();
  const saved = saveDailyOfficial(id, attempt, storage);
  expect(storage.stored()).toEqual({ [yesterday]: record, [id]: saved.record });
  expect(warn).toHaveBeenCalled();
});
