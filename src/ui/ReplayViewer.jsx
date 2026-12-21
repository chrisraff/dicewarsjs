import { useEffect, useRef, useState } from 'preact/hooks';
import { useEscape, useMountFocus } from './hooks/navigation.js';
import { competitorIndex } from '../arena/competitiveRoster.js';
import { getReplayLength } from '../arena/replayFormat.js';
import { sharedReplayLink } from '../controller/sharedReplay.js';
import { createGame, replayGame } from '../engine/GameRunner.js';
import { SetupDialog } from './SetupDialog.jsx';
import { copyText, useCopyField } from './copyText.js';
import { TableIcon, SeatBadge } from './tabletopIcons.jsx';
import './mapPreview.css';
import './replay.css';

const SPEEDS = [1, 2, 4, 8];
const MEDIA = {
  play: 'M6 4v16l13-8Z',
  pause: 'M5 4h5v16H5zm9 0h5v16h-5z',
  previous: 'M4 4h3v16H4zm16 0v16L8 12Z',
  next: 'M17 4h3v16h-3zM4 4v16l12-8Z',
};

function MediaIcon({ name }) {
  return (
    <svg className="tt-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d={MEDIA[name]} />
    </svg>
  );
}

// The replay already holds the history. Keep only board snapshots every 50
// actions and the current frame. Even after dragging straight to the end,
// stepping back then costs at most 49 actions, and playing forward costs one.
const CHECKPOINT = 50;
function frameAt(cache, index) {
  const { replay, checkpoints } = cache;
  if (!checkpoints.length) checkpoints.push(createGame({ ...replay.config, recordHistory: false }));

  // Checkpoints are contiguous from zero. Skip directly to the nearest one
  // unless the last displayed frame gives us a shorter path forward.
  const block = Math.min(Math.floor(index / CHECKPOINT), checkpoints.length - 1);
  let start = block * CHECKPOINT;
  let state = checkpoints[block];
  if (cache.index > start && cache.index <= index) {
    start = cache.index;
    state = cache.state;
  }
  while (start < index) {
    const end = Math.min(index, start + CHECKPOINT - (start % CHECKPOINT));
    state = replayGame(state, replay.actions.slice(start, end));
    if (end % CHECKPOINT === 0) checkpoints.push(state);
    start = end;
  }
  cache.index = index;
  cache.state = state;
  return state;
}

const COPY_FAILED = 'Copy failed';

// A blocked clipboard reveals a selected field for manual copying.
function CopyLink({ replay }) {
  const [feedback, setFeedback] = useState('');
  const [field, showText] = useCopyField(replay);
  useEffect(() => {
    if (!feedback) return undefined;
    const timeout = setTimeout(() => setFeedback(''), 2500);
    return () => clearTimeout(timeout);
  }, [feedback]);

  // A live region only speaks when its text changes. Clear first, in a render
  // of its own, so a second failed press is announced again.
  const announce = next => {
    setFeedback('');
    queueMicrotask(() => setFeedback(next));
  };

  function copy() {
    setFeedback('');
    const link = sharedReplayLink(replay);
    if (!link) {
      announce('Too long to link');
      return;
    }
    copyText(link, {
      onCopied: () => setFeedback('Copied!'),
      onFailed: err => {
        console.error('[ReplayViewer] Share failed:', err);
        showText(link);
        announce(COPY_FAILED);
      },
    });
  }

  return (
    <>
      <button type="button" className="tt-button tt-small replay-copy" onClick={copy}>
        {!feedback && <TableIcon name="link" />}
        <span aria-live="polite">
          {feedback || 'Copy link'}
          {feedback === COPY_FAILED && (
            <span className="sr-only"> Copy the link from the text box.</span>
          )}
        </span>
      </button>
      {field && (
        <input
          {...field}
          className="replay-link"
          type="text"
          aria-label="Replay link, ready to copy"
        />
      )}
    </>
  );
}

export function ReplayViewer({ replay, onStateChange, onBack, boardRef, colorBlind, settings }) {
  const total = getReplayLength(replay);
  const { bots = [], winner = null, turnCount = 0 } = replay.metadata;
  const playerCount = replay.config.playerCount ?? bots.length;
  const playerName = id => bots[id] || `Player ${id + 1}`;
  const badge = id => (
    <SeatBadge
      id={id}
      colorBlind={colorBlind}
      symbol={replay.metadata.competition ? competitorIndex(bots[id]) : id}
    />
  );
  const [{ index, playing }, setPlayback] = useState({ index: 0, playing: false });
  const [speed, setSpeed] = useState(1);
  const [showPlayers, setShowPlayers] = useState(false);
  const [error, setError] = useState(null);
  const primary = useMountFocus();
  useEscape(showPlayers ? null : onBack);
  const frames = useRef({ replay, checkpoints: [] });

  function seek(step) {
    setPlayback({ index: step, playing: false });
  }

  useEffect(() => {
    if (frames.current.replay !== replay) {
      frames.current = { replay, checkpoints: [] };
      seek(0);
      setError(null);
      if (index !== 0) return;
    }
    if (!onStateChange) return;
    try {
      onStateChange(frameAt(frames.current, index));
      setError(null);
    } catch (err) {
      console.error('[ReplayViewer] State reconstruction failed:', err);
      setError(`Could not show action ${index}. ${err.message}`);
      seek(index);
    }
  }, [replay, index, onStateChange]);

  useEffect(() => {
    if (!playing) return undefined;
    const interval = setInterval(() => {
      setPlayback(current => {
        if (!current.playing) return current;
        const next = current.index + 1;
        return { index: next, playing: next < total };
      });
    }, 500 / speed);
    return () => clearInterval(interval);
  }, [playing, speed, total]);

  return (
    <main className="dw-replay" aria-labelledby="replay-title">
      <div className="replay-layout">
        <header className="preview-header">
          <button
            type="button"
            className="preview-back"
            ref={!total ? primary : undefined}
            onClick={onBack}
            aria-label="Back"
            title="Back (Esc)"
          >
            <TableIcon name="back" />
            <span>Back</span>
          </button>
          <h1 id="replay-title">Replay</h1>
          {settings}
          <button
            type="button"
            className="replay-summary"
            aria-haspopup="dialog"
            title="View players"
            onClick={() => {
              seek(index);
              setShowPlayers(true);
            }}
          >
            {winner !== null && (
              <>
                {badge(winner)}
                <strong>{playerName(winner)}</strong> won ·{' '}
              </>
            )}
            {turnCount} {turnCount === 1 ? 'turn' : 'turns'} · {playerCount} players
            <TableIcon name="chevron" />
          </button>
        </header>
        <div className="replay-map" aria-hidden="true" ref={boardRef} />
        <section className="tt-card replay-deck" aria-label="Playback controls">
          {error && <p role="alert">{error}</p>}
          <label className="replay-progress">
            <span>
              Action {index} / {total}
            </span>
            <input
              type="range"
              min="0"
              max={total}
              value={index}
              aria-label="Replay position"
              aria-valuetext={`Action ${index} of ${total}`}
              onInput={event => seek(Number(event.currentTarget.value))}
              disabled={!total}
            />
          </label>
          <div className="replay-transport">
            <button
              type="button"
              className="tt-button"
              aria-label="Restart"
              title="Restart"
              disabled={!index}
              onClick={() => seek(0)}
            >
              <TableIcon name="refresh" />
            </button>
            <button
              type="button"
              className="tt-button"
              aria-label="Previous action"
              title="Previous action"
              disabled={!index}
              onClick={() => seek(index - 1)}
            >
              <MediaIcon name="previous" />
            </button>
            <button
              type="button"
              className="tt-button tt-gold"
              ref={total ? primary : undefined}
              disabled={!total}
              onClick={() => setPlayback({ index: index === total ? 0 : index, playing: !playing })}
            >
              <MediaIcon name={playing ? 'pause' : 'play'} />
              {playing ? 'Pause' : index === total && total ? 'Replay' : 'Play'}
            </button>
            <button
              type="button"
              className="tt-button"
              aria-label="Next action"
              title="Next action"
              disabled={index === total}
              onClick={() => seek(index + 1)}
            >
              <MediaIcon name="next" />
            </button>
          </div>
          <div className="replay-speed" role="group" aria-label="Playback speed">
            {SPEEDS.map(rate => (
              <button
                type="button"
                key={rate}
                aria-pressed={rate === speed}
                onClick={() => setSpeed(rate)}
              >
                {rate}x
              </button>
            ))}
          </div>
          <CopyLink replay={replay} />
        </section>
        {showPlayers && (
          <SetupDialog title="Replay players" onClose={() => setShowPlayers(false)}>
            <ol className="replay-players">
              {Array.from({ length: playerCount }, (_, id) => (
                <li key={id}>
                  {badge(id)}
                  <span>{playerName(id)}</span>
                  {id === winner && <strong>Winner</strong>}
                </li>
              ))}
            </ol>
          </SetupDialog>
        )}
      </div>
    </main>
  );
}
