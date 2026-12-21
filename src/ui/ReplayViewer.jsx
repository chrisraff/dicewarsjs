/**
 * The replay controls are shared by the standalone viewer and the live
 * canvas overlay. In the overlay the renderer fits the empty map slot.
 *
 * @module ui/ReplayViewer
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import { competitorIndex } from '../arena/competitiveRoster.js';
import { getReplayLength } from '../arena/replayFormat.js';
import { sharedReplayLink } from '../controller/sharedReplay.js';
import { createGame, replayGame } from '../engine/GameRunner.js';
import { SetupDialog } from './SetupDialog.jsx';
import { copyText } from './copyText.js';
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
function frameAt(replay, index, frames) {
  if (!frames.size) frames.set(0, createGame({ ...replay.config, recordHistory: false }));
  if (frames.has(index)) return frames.get(index);

  let start = 0;
  for (const key of frames.keys()) {
    if (key < index && key > start) start = key;
  }
  let state = frames.get(start);
  for (const key of frames.keys()) {
    if (key % CHECKPOINT !== 0) frames.delete(key);
  }
  while (start < index) {
    const end = Math.min(index, start + CHECKPOINT - (start % CHECKPOINT));
    state = replayGame(state, replay.actions.slice(start, end));
    frames.set(end, state);
    start = end;
  }
  return state;
}

const COPY_FAILED = 'Copy failed';

/*
 * Without a clipboard (an insecure context, some webviews) or with the write
 * refused, the link is revealed in a readonly field below the deck, focused and
 * selected, so it can still be copied by hand. `copyText` is shared with the
 * Daily Conquest result block, which falls back the same way.
 */
function CopyLink({ replay }) {
  const [feedback, setFeedback] = useState('');
  // `{ link }`, a new object per failure, so every failure selects it again.
  const [fallback, setFallback] = useState(null);
  const field = useRef(null);
  // A link revealed for one replay is not the link for the next.
  useEffect(() => {
    setFallback(null);
  }, [replay]);
  // After the commit: on the first failure the field does not exist before it.
  // The field follows the button in tab order, so focusing it moves the
  // keyboard one step on, to where Ctrl+C works.
  useEffect(() => {
    if (!fallback) return;
    field.current?.focus();
    field.current?.select();
  }, [fallback]);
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
        setFallback({ link });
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
      {fallback && (
        <input
          ref={field}
          className="replay-link"
          type="text"
          readOnly
          value={fallback.link}
          aria-label="Replay link, ready to copy"
        />
      )}
    </>
  );
}

/**
 * @param {Object} props
 * @param {import('../arena/replayFormat.js').Replay} props.replay
 * @param {Function} [props.onStateChange] - Publish the reconstructed frame to the renderer
 * @param {() => void} props.onBack - Return to the source of the replay
 * @param {boolean} [props.overlay] - Reserve space for the canvas between the header and controls
 * @param {Function} [props.boardRef] - Map slot for Pixi
 * @param {boolean} [props.colorBlind]
 * @param {import('preact').ComponentChildren} [props.settings]
 */
export function ReplayViewer({
  replay,
  onStateChange,
  onBack,
  overlay = false,
  boardRef,
  colorBlind,
  settings,
}) {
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
  const primary = useRef(null);
  const frames = useRef(new Map());
  const source = useRef(replay);

  function seek(step) {
    setPlayback({ index: step, playing: false });
  }

  useEffect(() => {
    primary.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    if (showPlayers) return undefined;
    // Settings handles Escape on document before it reaches window.
    const back = event => {
      if (event.key === 'Escape' && !event.defaultPrevented) onBack();
    };
    window.addEventListener('keydown', back);
    return () => window.removeEventListener('keydown', back);
  }, [onBack, showPlayers]);

  useEffect(() => {
    if (source.current !== replay) {
      source.current = replay;
      frames.current.clear();
      seek(0);
      setError(null);
      if (index !== 0) return;
    }
    if (!onStateChange) return;
    try {
      onStateChange(frameAt(replay, index, frames.current));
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
    <main className="dw-replay" aria-labelledby="replay-title" data-overlay={overlay || undefined}>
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
        {overlay && <div className="replay-map" aria-hidden="true" ref={boardRef} />}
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
