/**
 * The tile opens today's rules and standings. Only the first finished run is
 * scored. The same board stays available for practice after that.
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import { createDailyChallenge, dailyDate, formatDailyDate } from '../game/dailyChallenge.js';
import { DAILY_STORAGE_KEY, readDailyRecord } from '../store/dailyRecords.js';
import { fetchDailyLeaderboard, isLeaderboardEnabled } from '../game/dailyLeaderboard.js';
import { SetupDialog } from './SetupDialog.jsx';
import { TableIcon } from './tabletopIcons.jsx';
import './dailyChallenge.css';

function formatTurns(count) {
  return `${count} ${count === 1 ? 'turn' : 'turns'}`;
}

function tileSubtitle(official) {
  if (!official) return 'One map for everyone';
  if (official.won) return `Won in ${formatTurns(official.turns)} · Practice`;
  return official.drew ? 'Draw · Practice' : 'Eliminated · Practice';
}

function describeResult(official) {
  const turns = formatTurns(official.turns);
  if (official.won) return `Today: won in ${turns}.`;
  if (official.drew) return `Today: a draw after ${turns}.`;
  return `Today: eliminated after ${turns}.`;
}

/**
 * Keep the optional leaderboard warm between visits to the dialog. Ignore
 * late responses and warn once per card mount if the service is unavailable.
 */
function useDailyLeaderboard(date) {
  const [page, setPage] = useState(null);
  const warned = useRef(false);
  useEffect(() => {
    if (!isLeaderboardEnabled()) return undefined;
    let live = true;
    setPage(null);
    Promise.resolve()
      .then(() => fetchDailyLeaderboard(date))
      .then(result => {
        if (live) setPage(result);
      })
      .catch(err => {
        if (!live) return;
        setPage(null);
        if (err?.code !== 'disabled' && !warned.current) {
          warned.current = true;
          console.warn('[Daily Conquest] leaderboard unavailable:', err);
        }
      });
    return () => {
      live = false;
    };
  }, [date]);
  // The date can change one render before the effect clears yesterday's page.
  return page?.date === date ? page : null;
}

/** Winners are ranked by turns. Totals still matter on a day with no wins. */
function DailyStandings({ page }) {
  const { entries, totals } = page;
  return (
    <>
      {entries.length > 0 && (
        <ol aria-label="Today’s top three">
          {entries.slice(0, 3).map(entry => (
            <li key={entry.rank}>
              <span>#{entry.rank}</span>
              <span>{entry.name}</span>
              <span>{formatTurns(entry.turns)}</span>
            </li>
          ))}
        </ol>
      )}
      <div>
        {totals.finished === 0
          ? 'Nobody has finished today yet.'
          : `${totals.finished} finished today · ${totals.won} won`}
      </div>
    </>
  );
}

/**
 * @param {Object} props
 * @param {(date: string) => void} props.onStart - Play today's board (scored
 *   the first time it is completed, practice after that)
 */
export function DailyChallengeCard({ onStart }) {
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(dailyDate);
  const [{ record, available, streak }, setRecord] = useState(() =>
    readDailyRecord(createDailyChallenge(date).id)
  );
  const dateRef = useRef(date);
  dateRef.current = date;

  // A timer tick only checks the date. Focus and storage events can mean
  // another tab completed the same board, so they also refresh the record.
  const currentBoard = (reload = false) => {
    const today = dailyDate();
    if (reload || today !== dateRef.current) {
      setDate(today);
      setRecord(readDailyRecord(createDailyChallenge(today).id));
    }
    return today;
  };

  useEffect(() => {
    const refresh = () => currentBoard(true);
    const onStorage = event => {
      // A null key signals that another tab cleared all storage.
      if (event.key === null || event.key === DAILY_STORAGE_KEY) refresh();
    };
    const timer = setInterval(currentBoard, 60000);
    window.addEventListener('focus', refresh);
    window.addEventListener('storage', onStorage);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  // Midnight can fall between ticks, including while the dialog is open.
  const showDetails = () => {
    currentBoard();
    setOpen(true);
  };
  const start = () => {
    setOpen(false);
    onStart(currentBoard());
  };

  const page = useDailyLeaderboard(date);
  const official = record?.official ?? null;
  const submission = official?.submission ?? null;

  return (
    <section className="home-daily" aria-labelledby="dw-daily-title">
      {/* The button and its label share one grid cell. The h2 remains a
          navigable heading outside the button's presentational subtree. */}
      <button
        className="daily-tile"
        type="button"
        aria-labelledby="dw-daily-title"
        aria-describedby="dw-daily-subtitle"
        aria-haspopup="dialog"
        onClick={showDetails}
      />
      <div className="daily-label">
        <span className="daily-badge">
          <TableIcon name="calendar" />
        </span>
        <div>
          <h2 id="dw-daily-title">Daily Conquest</h2>
          <span id="dw-daily-subtitle">{tileSubtitle(official)}</span>
        </div>
        <TableIcon name="chevron" />
      </div>
      {open && (
        <SetupDialog
          title="Daily Conquest"
          onClose={() => setOpen(false)}
          actions={
            <button type="button" className="home-primary" onClick={start}>
              {official ? 'Practice' : 'Play daily'}
            </button>
          }
        >
          <div className="daily-details">
            <p className="daily-date">
              <time dateTime={date}>{formatDailyDate(date)}</time> · New board at 00:00 UTC
            </p>
            <p>4 players · Small · Standard · Fair dice</p>
            {official ? (
              <>
                <strong>{describeResult(official)}</strong>
                {submission && (
                  <p>
                    Posted as {submission.name}
                    {submission.rank ? ` · #${submission.rank}` : ''}
                  </p>
                )}
                <p>Practice runs don’t count.</p>
              </>
            ) : (
              <>
                <p>
                  Everyone gets the same board and the same dice. Win in as few turns as you can.
                </p>
                <p>
                  <strong>Your first finished run is the scored one.</strong> Practice runs don’t
                  count.
                </p>
                {!available && <p>Personal results can’t be saved in this browser.</p>}
              </>
            )}
            {streak >= 2 && <p>Streak: {streak} days</p>}
            {/* Reserve the leaderboard slot so the action stays put while loading. */}
            {isLeaderboardEnabled() && (
              <div className="dw-daily-board">{page && <DailyStandings page={page} />}</div>
            )}
          </div>
        </SetupDialog>
      )}
    </section>
  );
}
