import { useState, useEffect, useRef } from 'preact/hooks';
import { prepareReplay } from '../controller/sharedReplay.js';
import { Leaderboard, flagBadgeText } from './Leaderboard.jsx';
import { MenuScreen } from './menuChrome.jsx';
import { TableIcon } from './tabletopIcons.jsx';
import { AddBotViaGithub } from './AddBotViaGithub.jsx';

async function loadJson(path, signal) {
  const response = await fetch(path, { signal });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

function NotableMatches({ replays, onViewReplay }) {
  const pending = useRef(null);
  const [loading, setLoading] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => () => pending.current?.abort(), []);

  async function watch(file, button) {
    if (pending.current) return;
    pending.current = new AbortController();
    const { signal } = pending.current;
    setLoading(file);
    setError(null);
    let replay = null;
    try {
      const recording = await loadJson(`data/replays/${file}`, signal);
      if (!signal.aborted) replay = prepareReplay(recording);
    } catch (err) {
      if (!signal.aborted) {
        console.warn('[Leaderboard] Could not load replay:', err);
        setError(`Could not load replay: ${err.message}`);
      }
    } finally {
      if (!signal.aborted) setLoading(null);
      pending.current = null;
    }
    // Switching tabs while loading must never drag the player back to a replay.
    // Navigation errors are not load errors, so they propagate instead of being shown here.
    if (replay && !signal.aborted) onViewReplay(replay, button);
  }

  return (
    <section className="tt-card lb-matches">
      <h2>Notable matches</h2>
      {error && (
        <p role="alert" className="hub-error">
          {error}
        </p>
      )}
      <ol>
        {replays.map(({ file, bots, turns, winner }, index) => {
          // The name starts with the visible word, busy or not (WCAG 2.5.3, #253).
          const action = loading === file ? 'Loading…' : 'Watch';
          return (
            <li key={file}>
              <details>
                <summary>
                  <span>{winner ? `${winner} wins` : `Match ${index + 1}`}</span>
                  <span>
                    {turns} turns · {bots.length} bots <TableIcon name="chevron" />
                  </span>
                </summary>
                <p>{bots.join(', ')}</p>
              </details>
              <button
                type="button"
                className="tt-button tt-small"
                aria-label={`${action} match ${index + 1}`}
                disabled={loading != null}
                onClick={event => watch(file, event.currentTarget)}
              >
                <TableIcon name="eye" />
                {action}
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function Standings({ data, colorBlind }) {
  return (
    <section className="tt-card lb-card" aria-label="Rankings">
      {data.bots?.length ? (
        <Leaderboard bots={data.bots} colorBlind={colorBlind} />
      ) : (
        <p>
          {data.tournamentCount > 0
            ? 'No ranked bots this run.'
            : 'No tournament results yet. Check back after the first run!'}
        </p>
      )}
      {/* Older files lack flagged. Keep the note visible even if every bot failed. */}
      {data.flagged?.length > 0 && (
        <p className="lb-exclusions">
          Excluded this run because of errors on most turns{' '}
          {data.flagged.map(f => (
            <span key={f.name} className="lb-flag">
              {f.name} ({flagBadgeText(f)})
            </span>
          ))}
        </p>
      )}
    </section>
  );
}

export function OnlineLeaderboardScreen({ onViewReplay, colorBlind }) {
  const [data, setData] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState(null);

  useEffect(() => {
    const request = new AbortController();
    loadJson('data/leaderboard.json', request.signal)
      .then(json => {
        if (!request.signal.aborted) setData(json);
      })
      .catch(err => {
        if (!request.signal.aborted) setError(`Could not load leaderboard: ${err.message}`);
      });
    return () => request.abort();
  }, [attempt]);

  const subtitle = data?.updatedAt && (
    <>
      {data.tournamentCount.toLocaleString()} tournament{data.tournamentCount !== 1 ? 's' : ''} ·{' '}
      {data.totalGamesPlayed.toLocaleString()} {data.totalGamesPlayed === 1 ? 'game' : 'games'} ·
      Updated{' '}
      <time dateTime={data.updatedAt}>
        {new Date(data.updatedAt).toLocaleDateString(undefined, {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
        })}
      </time>
    </>
  );
  const matches = data?.replays?.length > 0 && Boolean(onViewReplay);

  return (
    <MenuScreen title="Leaderboard" subtitle={subtitle}>
      {data ? (
        <div className={matches ? 'lb-layout' : 'lb-solo'}>
          <Standings data={data} colorBlind={colorBlind} />
          {matches && <NotableMatches replays={data.replays} onViewReplay={onViewReplay} />}
        </div>
      ) : (
        <div className="tt-card lb-message" aria-live="polite">
          {error ? (
            <>
              <p className="hub-error">{error}</p>
              <button
                type="button"
                className="tt-button"
                onClick={() => {
                  setError(null);
                  setAttempt(attempt + 1);
                }}
              >
                <TableIcon name="refresh" />
                Retry
              </button>
            </>
          ) : (
            'Loading…'
          )}
        </div>
      )}
      <AddBotViaGithub />
    </MenuScreen>
  );
}
