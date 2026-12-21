import { useEffect, useRef, useState } from 'preact/hooks';
import { useGameStore } from './hooks/useGameStore.js';
import { playerName } from '../store/GameStore.js';
import { MatchReport } from './MatchReport.jsx';
import { formatDailyDate } from '../game/dailyChallenge.js';
import { formatDailyShare } from '../game/dailyShare.js';
import { isLeaderboardEnabled, normalizeName } from '../game/dailyLeaderboard.js';
import { SeatBadge, TableIcon } from './tabletopIcons.jsx';
import { copyText, useCopyField } from './copyText.js';
import './results.css';

const NAME_STORAGE_KEY = 'dicewars_daily_name';

function readRememberedName() {
  try {
    return localStorage.getItem(NAME_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

// Prefill the form tomorrow where storage is available.
function rememberName(name) {
  try {
    localStorage.setItem(NAME_STORAGE_KEY, name);
  } catch {
    // Storage can be blocked even though the post succeeded.
  }
}

function confirmationFor(posting) {
  if (!posting) return null;
  return `Posted as ${posting.name}${posting.rank ? ` · #${posting.rank}` : ''}`;
}

// Share only scored runs. Keep one live region outside the buttons so
// repeated confirmations can be announced without renaming the controls.
function DailyShareBlock({ shareText, submission, onSubmitScore, firstControlRef }) {
  const [field, showText] = useCopyField(shareText);
  const [name, setName] = useState(readRememberedName);
  const [pending, setPending] = useState(false);
  const [posted, setPosted] = useState(null);
  const [status, setStatus] = useState(null);
  const copiedTimer = useRef(null);

  useEffect(() => () => clearTimeout(copiedTimer.current), []);

  function revealText() {
    showText(shareText);
    setStatus(null);
    // Clear the live region before repeating the same cue.
    queueMicrotask(() => {
      setStatus({ text: 'Copy your result from the text box.', tone: 'info' });
    });
  }

  function copy() {
    setStatus(null);
    copyText(shareText, {
      onCopied: () => {
        const copied = { text: 'Copied', tone: 'info' };
        setStatus(copied);
        clearTimeout(copiedTimer.current);
        // A later post or error owns its own message.
        copiedTimer.current = setTimeout(
          () => setStatus(current => (current === copied ? null : current)),
          2500
        );
      },
      onFailed: revealText,
    });
  }

  async function share() {
    try {
      await navigator.share({ text: shareText });
    } catch (err) {
      if (err?.name !== 'AbortError') revealText();
    }
  }

  const alreadyPosted = submission ?? posted;
  async function submit(event) {
    event.preventDefault();
    if (pending || alreadyPosted || !onSubmitScore) return;
    setPending(true);
    setStatus(null);
    try {
      // The controller validates the original input. Show the normalized
      // name that the leaderboard stores, including in tomorrow's prefill.
      const result = await onSubmitScore(name);
      const posting = { name: normalizeName(name) ?? name, rank: result?.rank };
      rememberName(posting.name);
      setPosted(posting);
      setStatus({ text: confirmationFor(posting), tone: 'quiet' });
    } catch (err) {
      // Only coded leaderboard errors carry a player-facing message.
      if (!err?.code) console.error('[Daily Conquest] Submission failed:', err);
      setStatus({
        text: (err?.code && err.message) || 'Could not post your result.',
        tone: 'error',
      });
    } finally {
      setPending(false);
    }
  }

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
        {typeof globalThis.navigator?.share === 'function' && (
          <button type="button" className="tt-button dw-share-btn" onClick={share}>
            Share
          </button>
        )}
      </div>
      {field && (
        <textarea
          className="dw-share-text"
          {...field}
          rows={4}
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
          {/* aria-disabled preserves focus. submit() guards repeated submits. */}
          <button
            type="submit"
            className="tt-button dw-share-btn"
            aria-disabled={pending || alreadyPosted ? 'true' : undefined}
          >
            {confirmationFor(alreadyPosted) ?? (pending ? 'Posting…' : 'Post')}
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

export function GameOverScreen({
  store,
  onTitle,
  onHistory,
  onSpectate,
  onRules,
  onRetry,
  onSubmitScore,
}) {
  const [gameState, prefs, playerNames] = useGameStore(store, s => [
    s.gameState,
    s.preferences,
    s.playerNames,
  ]);
  const [humanPlayerIndex, humanEliminated, gameOverReason] = useGameStore(store, s => [
    s.humanPlayerIndex,
    s.humanEliminated,
    s.gameOverReason,
  ]);
  const [error, rulesOpen] = useGameStore(store, s => [s.error, s.rulesOpen]);
  const [journal, daily, dailyResult] = useGameStore(store, s => [
    s.matchJournal,
    s.dailyChallenge,
    s.dailyResult,
  ]);

  const homeRef = useRef(null);
  const shareRef = useRef(null);
  const focusClaimed = useRef(false);

  // Let the card scroll the first action into view on short screens.
  // Wait for any existing Rules dialog and leave later focus returns to it.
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

  let subtitle;
  let subtitleSeat = null;
  if (!isHumanWinner) {
    if (humanEliminated) subtitle = 'You were eliminated!';
    else if (winner !== null) {
      subtitle = `${playerName(playerNames, winner)} wins!`;
      subtitleSeat = winner;
    } else if (gameOverReason === 'turnLimit') subtitle = 'Draw: turn limit reached';
  }

  // Spectating can change the board verdict after elimination. Share the frozen
  // personal result, even when local storage refused to keep the record.
  const outcome = dailyResult?.official && dailyResult.outcome;
  const shareText =
    daily &&
    outcome &&
    formatDailyShare({
      ...outcome,
      date: daily.date,
      streak: dailyResult.streak,
    });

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
            submission={dailyResult.record?.official?.submission}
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
