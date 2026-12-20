/**
 * Game Over Screen
 *
 * Shows the outcome, campaign report and actions available after a match.
 * Only a scored Daily Conquest run can be shared or posted.
 *
 * @module ui/GameOverScreen
 */

import { useEffect, useRef, useState } from 'preact/hooks';
import { useGameStore } from './hooks/useGameStore.js';
import { playerName } from '../store/GameStore.js';
import { MatchReport } from './MatchReport.jsx';
import { formatDailyDate } from '../game/dailyChallenge.js';
import { formatDailyShare } from '../game/dailyShare.js';
import { isLeaderboardEnabled, normalizeName } from '../game/dailyLeaderboard.js';
import { SeatBadge, TableIcon } from './tabletopIcons.jsx';
import './results.css';

/**
 * localStorage key for the name last posted to the daily leaderboard, so the
 * form is prefilled tomorrow. Named for what it holds; nothing else reads it.
 */
const NAME_STORAGE_KEY = 'dicewars_daily_name';

/** How long the inline "Copied" confirmation stays up. */
const COPIED_MS = 2500;

/** The name last posted, or ''. A browser that refuses storage just starts blank. */
function readRememberedName() {
  try {
    return localStorage.getItem(NAME_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

/** Remember the name for tomorrow. A refusal here costs nothing worth reporting. */
function rememberName(name) {
  try {
    localStorage.setItem(NAME_STORAGE_KEY, name);
  } catch {
    /* A browser that refuses storage simply won't prefill next time. */
  }
}

/**
 * "Posted as ACE · #4" — the leaderboard confirmation, from whichever record of
 * the posting is in hand (the stored submission, or the one just made).
 *
 * @param {{ name: string, rank: number | null } | null} posting
 * @returns {string | null}
 */
function confirmationFor(posting) {
  if (!posting) return null;
  return `Posted as ${posting.name}${posting.rank ? ` · #${posting.rank}` : ''}`;
}

/**
 * The share/post block for a scored daily result: Copy result (and Share where
 * the platform has a share sheet), then the leaderboard form.
 *
 * The clipboard is not assumed. `navigator.clipboard` is absent outside secure
 * contexts and `writeText` can reject on a permission prompt, so either one
 * falls back to a readonly textarea holding the same text, selected and ready
 * to copy by hand — the result is never unreachable.
 *
 * Every outcome — copied, posted, refused — is announced through ONE
 * `aria-live` element that is a sibling of the controls and is present (empty)
 * from the first render. It is not inside a button: a live region that only
 * exists once there is something to say is not reliably announced, and a
 * confirmation buried in a focused button's accessible NAME is a name change
 * screen readers routinely miss. This screen still has exactly one
 * `role="status"` and it belongs to App's ScreenReaderAnnouncer; this element
 * deliberately carries none.
 *
 * @param {Object} props
 * @param {string} props.shareText - The pasteable result (dailyShare.js)
 * @param {Object | null} props.submission - record.official.submission, if posted
 * @param {(name: string) => Promise<Object>} [props.onSubmitScore]
 * @param {{ current: HTMLElement | null }} [props.firstControlRef] - Set to
 *   Copy result, this block's first control, so the screen can place its one
 *   mount-focus claim here instead of on Home below the fold.
 */
function DailyShareBlock({ shareText, submission, onSubmitScore, firstControlRef }) {
  const [showText, setShowText] = useState(false);
  const [name, setName] = useState(readRememberedName);
  const [pending, setPending] = useState(false);
  const [posted, setPosted] = useState(null);
  /* `{ text, tone }` for the one live element; `quiet` is announced but not
     shown, for an outcome another control already displays. */
  const [status, setStatus] = useState(null);
  const textRef = useRef(null);
  const copiedTimer = useRef(null);

  useEffect(() => () => clearTimeout(copiedTimer.current), []);

  /*
   * A line is always cleared before it is set again, in a render of its own. A
   * live region only speaks when its text CHANGES, so saying the same sentence
   * twice — a second COPY inside the confirmation window, a second press with
   * no clipboard behind it — is a setState no-op that announces nothing at all.
   *
   * `post()` and `copy()` get that empty render for free: both clear in the
   * click and answer something asynchronous (a round trip, the clipboard) in a
   * later tick. `revealText()` decides and speaks in the same breath, so the
   * microtask is what hands the DOM the empty render in between.
   */
  const announce = next => {
    setStatus(null);
    queueMicrotask(() => setStatus(next));
  };

  const revealText = () => {
    setShowText(true);
    announce({ text: 'Copy your result from the text box.', tone: 'info' });
    // Queued: the textarea does not exist until this render commits.
    queueMicrotask(() => textRef.current?.select());
  };

  /*
   * All three handlers call out SYNCHRONOUSLY, inside the click, and only then
   * await. The clipboard and the share sheet are gated on transient user
   * activation, which a `Promise.resolve().then(...)` hop spends before the
   * call is made — the copy would be refused in exactly the browsers that are
   * strictest about it. A synchronous throw (no permission, no share target) is
   * handled here rather than left to a rejection that never comes.
   */
  const copy = () => {
    // Cleared in the click, said again when the clipboard answers — the same
    // two-render shape `post()` uses, and what makes a repeat press audible.
    setStatus(null);
    const clipboard = typeof navigator === 'undefined' ? null : navigator.clipboard;
    if (typeof clipboard?.writeText !== 'function') {
      revealText();
      return;
    }
    let written;
    try {
      written = clipboard.writeText(shareText);
    } catch {
      revealText();
      return;
    }
    Promise.resolve(written)
      .then(() => {
        const copied = { text: 'Copied', tone: 'info' };
        setStatus(copied);
        clearTimeout(copiedTimer.current);
        // Only clears its own message: a post that landed in the meantime keeps
        // its confirmation up rather than being wiped by the copy's timer.
        copiedTimer.current = setTimeout(
          () => setStatus(current => (current === copied ? null : current)),
          COPIED_MS
        );
      })
      .catch(revealText);
  };

  const share = () => {
    try {
      Promise.resolve(navigator.share({ text: shareText })).catch(err => {
        // A cancelled share sheet is the user saying no, and gets no answer.
        // Anything else IS a failure, and the result must still be reachable.
        if (err?.name !== 'AbortError') revealText();
      });
    } catch {
      /* No share target after all — fall back to the text itself. */
      revealText();
    }
  };

  const alreadyPosted = submission ?? posted;
  const confirmation = confirmationFor(alreadyPosted);

  const post = () => {
    if (pending || alreadyPosted || !onSubmitScore) return;
    /*
     * The server normalizes (trim, collapse whitespace) before it stores a
     * name, so the confirmation and the remembered prefill have to be the
     * normalized form too, or " ace " comes back tomorrow and reads as a
     * different player than the leaderboard shows. The RAW value is what gets
     * submitted: rejecting it here would duplicate the controller's own
     * validation and its coded error message.
     */
    const raw = name;
    const normalized = normalizeName(raw) ?? raw;
    setPending(true);
    setStatus(null);
    /*
     * `.code` is the leaderboard client's own contract (dailyLeaderboard.js):
     * a coded rejection carries a sentence written FOR the player, and that is
     * the one we print. Anything else is a bug on our side — a broken store
     * subscriber, a TypeError — whose message is jargon at best and internals
     * at worst, so it goes to the console (where it was previously lost
     * entirely) and the card says the one thing a player can act on.
     */
    const fail = err => {
      const coded = Boolean(err?.code);
      if (!coded) console.error('[Daily Conquest] Submission failed:', err);
      setStatus({
        text: (coded && err.message) || 'Could not post your result.',
        tone: 'error',
      });
      setPending(false);
    };
    let submitted;
    try {
      submitted = onSubmitScore(raw);
    } catch (err) {
      fail(err);
      return;
    }
    Promise.resolve(submitted)
      .then(result => {
        rememberName(normalized);
        const posting = { name: normalized, rank: result?.rank ?? null };
        setPosted(posting);
        setPending(false);
        // `quiet`: the Post button now shows this same line, so the live
        // element announces it without printing it on the card twice.
        setStatus({ text: confirmationFor(posting), tone: 'quiet' });
      })
      .catch(fail);
  };

  const submit = event => {
    // Enter in the name field is a submit, and the browser would navigate.
    event.preventDefault();
    post();
  };

  const liveClass =
    status?.tone === 'error' ? 'dw-daily-live dw-daily-live-error' : 'dw-daily-live';

  return (
    <section className="dw-daily-actions" aria-labelledby="dw-daily-actions-title">
      <div className="dw-daily-row">
        <h2 id="dw-daily-actions-title">Your result</h2>
        <button
          type="button"
          className="tt-button dw-share-btn"
          onClick={copy}
          ref={firstControlRef}
        >
          Copy result
        </button>
        {typeof navigator !== 'undefined' && typeof navigator.share === 'function' && (
          <button type="button" className="tt-button dw-share-btn" onClick={share}>
            Share
          </button>
        )}
      </div>
      {showText && (
        <textarea
          className="dw-share-text"
          ref={textRef}
          readOnly
          rows={4}
          value={shareText}
          aria-label="Your result, ready to copy"
        />
      )}
      {/* Keep the form mounted so a successful post leaves focus on the
          submit button or the name field, whichever triggered the post. */}
      {isLeaderboardEnabled() && (
        <form className="dw-daily-row" onSubmit={submit}>
          <label htmlFor="dw-daily-name">Name</label>
          <input
            id="dw-daily-name"
            className="dw-daily-name"
            type="text"
            maxLength={16}
            value={alreadyPosted ? alreadyPosted.name : name}
            readOnly={Boolean(alreadyPosted)}
            aria-describedby="dw-daily-status"
            aria-invalid={status?.tone === 'error' ? 'true' : undefined}
            onInput={event => setName(event.target.value)}
          />
          {/* aria-disabled preserves focus. post() guards repeated submits. */}
          <button
            type="submit"
            className="tt-button dw-share-btn"
            aria-disabled={pending || alreadyPosted ? 'true' : undefined}
          >
            {confirmation ?? (pending ? 'Posting…' : 'Post')}
          </button>
        </form>
      )}
      {/* Keep one live line mounted across messages, including confirmations
          already shown on the button and spoken via the visually hidden span. */}
      <p id="dw-daily-status" className={liveClass} aria-live="polite">
        <span className={status?.tone === 'quiet' ? 'sr-only' : undefined}>
          {status?.text ?? ''}
        </span>
      </p>
    </section>
  );
}

/**
 * @param {Object} props
 * @param {Object} props.store - GameStore instance
 * @param {() => void} props.onTitle
 * @param {() => void} [props.onHistory]
 * @param {() => void} [props.onRetry] - Replay this starting board and setup.
 *   Replaying a daily starts an unscored practice run.
 * @param {() => void} [props.onSpectate]
 * @param {() => void} [props.onRules] - Opens the "How to play" reference: the
 *   end of a game you lost is when a rule you missed is worth looking up.
 * @param {(name: string) => Promise<Object>} [props.onSubmitScore] - Post this
 *   daily result to the shared leaderboard (controller.submitDailyScore).
 */
export function GameOverScreen({
  store,
  onTitle,
  onHistory,
  onSpectate,
  onRules,
  onRetry,
  onSubmitScore,
}) {
  const gameState = useGameStore(store, s => s.gameState);
  const prefs = useGameStore(store, s => s.preferences);
  const humanPlayerIndex = useGameStore(store, s => s.humanPlayerIndex);
  const humanEliminated = useGameStore(store, s => s.humanEliminated);
  const error = useGameStore(store, s => s.error);
  const gameOverReason = useGameStore(store, s => s.gameOverReason);
  const playerNames = useGameStore(store, s => s.playerNames);
  const journal = useGameStore(store, s => s.matchJournal);
  const daily = useGameStore(store, s => s.dailyChallenge);
  const dailyResult = useGameStore(store, s => s.dailyResult);

  const homeRef = useRef(null);
  const shareRef = useRef(null);
  const rulesOpen = useGameStore(store, s => s.rulesOpen);
  const focusClaimed = useRef(false);

  /*
   * The game can end on its own, or this screen can remount after History.
   * Focus the first action so keyboard users can continue. On a scored daily
   * that means Copy result, above Home. Let the card scroll the focused
   * button into view on short screens.
   *
   * If the rules card outlives the match, wait for its focus trap to close.
   * Claim focus just once so opening How to play from here restores focus to
   * its own trigger on close.
   */
  useEffect(() => {
    if (rulesOpen || focusClaimed.current) return;
    focusClaimed.current = true;
    (shareRef.current ?? homeRef.current)?.focus();
  }, [rulesOpen]);

  if (!gameState) return null;

  const winner = gameState.winner;

  const isHumanWinner = winner !== null && winner === humanPlayerIndex;
  const canSpectate = humanEliminated && Boolean(onSpectate);
  const showRules = !isHumanWinner && Boolean(onRules);
  const heading = isHumanWinner ? 'You win!' : 'Game over';

  // The seat the subtitle names, if any — the one line here that belongs to a
  // particular player, so the one that gets a badge. Null for the draw and for
  // "You were eliminated!", which are about the game rather than about a seat.
  let subtitleSeat = null;
  let subtitle = null;
  if (isHumanWinner) {
    subtitle = null; // heading says it all
  } else if (humanEliminated) {
    subtitle = 'You were eliminated!';
  } else if (winner !== null) {
    subtitle = `${playerName(playerNames, winner)} wins!`;
    subtitleSeat = winner;
  } else if (gameOverReason === 'turnLimit') {
    // No conquest before the turn cap — a stalemate (typically AI-vs-AI) ended as a draw.
    // Fires for any winnerless game that hits the cap, including a human still alive at 300.
    subtitle = 'Draw: turn limit reached';
  }

  // Use the frozen outcome. Spectating after elimination can change the
  // final board verdict, while the daily result stays an elimination.
  // The result is still shareable when browser storage was unavailable.
  const outcome = dailyResult?.official ? (dailyResult.outcome ?? null) : null;
  const official = dailyResult?.record?.official ?? null;
  const shareText =
    daily && outcome
      ? formatDailyShare({
          date: daily.date,
          won: Boolean(outcome.won),
          turns: outcome.turns,
          attacks: outcome.attacks,
          captures: outcome.captures,
          streak: dailyResult.streak,
          drew: Boolean(outcome.drew),
        })
      : null;

  const historyButton = onHistory && (
    <button type="button" className="tt-button" onClick={onHistory}>
      History
    </button>
  );
  const retryButton = onRetry && (
    <button
      type="button"
      className="tt-button"
      onClick={onRetry}
      title={
        daily
          ? 'Play today’s board again — practice runs are not scored'
          : 'Replay the same starting board and lineup'
      }
    >
      <TableIcon name="refresh" />
      {daily ? 'Practice again' : 'Try again'}
    </button>
  );
  const [nextToHome, below] = isHumanWinner
    ? [historyButton, retryButton]
    : [retryButton, historyButton];

  return (
    <main className="dw-result" aria-labelledby="dw-result-heading">
      <div className="tt-card result-card">
        <header className="result-head">
          {daily && (
            <div className="tt-label">
              Daily Conquest · {formatDailyDate(daily.date)}
              {daily.practice ? ' · Practice' : ''}
            </div>
          )}
          <h1 id="dw-result-heading">
            <span className="tt-badge" data-win={isHumanWinner || undefined}>
              <TableIcon name={isHumanWinner ? 'crown' : 'swords'} />
            </span>
            {heading}
          </h1>
          {subtitle && (
            <p>
              {subtitleSeat !== null && (
                <SeatBadge id={subtitleSeat} colorBlind={prefs?.colorBlindMode} />
              )}
              {subtitle}
            </p>
          )}
        </header>
        {error && (
          <p role="alert" className="result-error">
            {error}
          </p>
        )}
        <MatchReport journal={journal} daily={daily} dailyResult={dailyResult} />
        {shareText && (
          <DailyShareBlock
            shareText={shareText}
            submission={official?.submission ?? null}
            onSubmitScore={onSubmitScore}
            firstControlRef={shareRef}
          />
        )}
        {daily && dailyResult && !dailyResult.official && (
          <p className="dw-result-practice">Practice run · not scored</p>
        )}
        <div className="result-actions">
          <button type="button" className="tt-button tt-gold" onClick={onTitle} ref={homeRef}>
            Home
          </button>
          {nextToHome}
        </div>
        {(below || canSpectate || showRules) && (
          <div className="result-links">
            {below}
            {canSpectate && (
              <button type="button" className="tt-button" onClick={onSpectate}>
                <TableIcon name="eye" />
                Spectate
              </button>
            )}
            {showRules && (
              <button
                type="button"
                className="tt-button"
                onClick={onRules}
                aria-label="How to play: the rules in one card"
              >
                <TableIcon name="book" />
                How to play
              </button>
            )}
          </div>
        )}
      </div>
    </main>
  );
}
