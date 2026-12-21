import { useEffect, useRef, useState } from 'preact/hooks';
import { COMPETITIVE_ROSTER } from '../arena/competitiveRoster.js';
import { useCompetition } from './hooks/useCompetition.js';
import { MenuScreen } from './menuChrome.jsx';
import { SeatBadge, TableIcon } from './tabletopIcons.jsx';
import { Leaderboard } from './Leaderboard.jsx';
import './competition.css';

const SETUPS = {
  arena: {
    title: 'Arena',
    subtitle: 'Run a series of games to compare bot ratings and win rates.',
    action: 'Run arena',
    counts: [5, 10, 25, 50, 100],
    defaultCount: 25,
  },
  tournament: {
    title: 'Tournament',
    subtitle: 'Pick a format and see which bot takes the crown.',
    action: 'Start tournament',
    counts: [1, 3, 5, 7],
    defaultCount: 3,
    formats: [
      { id: 'round-robin', name: 'Round robin' },
      { id: 'single-elimination', name: 'Elimination' },
    ],
  },
};

const GROUPS = [
  { label: 'Self-play bots', bots: COMPETITIVE_ROSTER.filter(bot => bot.persona) },
  { label: 'General bots', bots: COMPETITIVE_ROSTER.filter(bot => !bot.persona) },
];

function BotPicker({ selected, onChange, colorBlind }) {
  function toggle(id) {
    if (selected.size === 2 && selected.has(id)) return;
    const next = new Set(selected);
    if (!next.has(id)) next.add(id);
    else next.delete(id);
    onChange(next);
  }

  return (
    <section className="tt-card bot-picker">
      <div className="bot-heading">
        <h2>Choose bots</h2>
        <span aria-live="polite">{selected.size} selected</span>
      </div>
      <div className="bot-groups">
        {GROUPS.map(({ label, bots }, i) => (
          <div role="group" aria-label={label} key={label}>
            <div className="tt-label">{label}</div>
            {bots.map(bot => {
              const picked = selected.has(bot.id);
              return (
                <button
                  type="button"
                  key={bot.id}
                  className="bot-entry"
                  aria-pressed={picked}
                  aria-disabled={picked && selected.size === 2}
                  onClick={() => toggle(bot.id)}
                >
                  <SeatBadge id={COMPETITIVE_ROSTER.indexOf(bot)} colorBlind={colorBlind} />
                  {bot.name}
                  <span className="bot-check">{picked && <TableIcon name="check" />}</span>
                </button>
              );
            })}
            {i === 0 && <p className="bot-minimum">2 bots minimum</p>}
          </div>
        ))}
      </div>
    </section>
  );
}

function ChoiceRow({ label, options, value, onChange }) {
  return (
    <div>
      <div className="tt-label">{label}</div>
      <div className="bot-choices" role="group" aria-label={label}>
        {options.map(({ id, name }) => (
          <button type="button" key={id} aria-pressed={id === value} onClick={() => onChange(id)}>
            {name}
          </button>
        ))}
      </div>
    </div>
  );
}

function MatchResults({ result, onViewReplay, onReset, colorBlind }) {
  const title = useRef(null);
  useEffect(() => {
    // The launch button has unmounted. Leave focus alone if the player has
    // moved to navigation or Settings while the simulation was running.
    if (document.activeElement === document.body) title.current.focus();
  }, []);
  const { champion, totalGames, failedGames, avgTurns, aborted, replay } = result;
  return (
    <section className="tt-card match-results">
      <h2 tabIndex={-1} ref={title}>
        <TableIcon name="crown" />
        {totalGames > 0 && champion ? `${champion} wins` : 'Results'}
      </h2>
      <p>
        {totalGames} {totalGames === 1 ? 'game' : 'games'} played
        {avgTurns != null && ` · ${avgTurns} turns per game`}
        {failedGames > 0 && ` · ${failedGames} failed`}
      </p>
      {aborted && <p role="alert">Stopped early because more than half the games failed.</p>}
      {totalGames > 0 && champion && champion !== result.bots[0]?.name && (
        <p>The bracket decides the winner. Standings rank bots by points.</p>
      )}
      {totalGames > 0 ? (
        <Leaderboard bots={result.bots} flagged={result.flagged} colorBlind={colorBlind} />
      ) : (
        <p role="alert">No games finished. Try a different setup.</p>
      )}
      <div className="match-actions">
        <button type="button" className="tt-button" onClick={onReset}>
          <TableIcon name="back" />
          Change setup
        </button>
        {replay && onViewReplay && (
          <button
            type="button"
            className="tt-button tt-gold"
            onClick={event => onViewReplay(replay, event.currentTarget)}
          >
            <TableIcon name="eye" />
            View last replay
          </button>
        )}
      </div>
    </section>
  );
}

export default function BotCompetition({ screen, onViewReplay, colorBlind }) {
  const { title, subtitle, action, formats, counts, defaultCount } = SETUPS[screen];
  const [selected, setSelected] = useState(() => new Set(COMPETITIVE_ROSTER.map(bot => bot.id)));
  const [mode, setMode] = useState(formats?.[0].id ?? 'arena');
  const [games, setGames] = useState(defaultCount);
  const { result, progress, error, start, reset } = useCompetition();
  const running = progress != null;
  const total = mode === 'single-elimination' ? (selected.size - 1) * games : games;
  const launch = useRef(null);
  const returnToSetup = useRef(false);

  // Keep the focused launch button mounted during a run. Only move focus on
  // returning from results. TopNav takes it on first entry.
  useEffect(() => {
    if (!result && returnToSetup.current) {
      launch.current.focus();
      returnToSetup.current = false;
    }
  }, [result]);

  function run() {
    if (running) reset();
    else start({ mode, games, botIds: [...selected] });
  }

  return (
    <MenuScreen title={title} subtitle={!result && subtitle}>
      {result ? (
        <MatchResults
          result={result}
          colorBlind={colorBlind}
          onViewReplay={onViewReplay}
          onReset={() => {
            returnToSetup.current = true;
            reset();
          }}
        />
      ) : (
        <div className="bot-setup">
          <fieldset disabled={running} className="bot-field">
            <BotPicker selected={selected} onChange={setSelected} colorBlind={colorBlind} />
          </fieldset>
          <section className="tt-card bot-config">
            <h2>Match settings</h2>
            <fieldset disabled={running} className="bot-field bot-options">
              {formats && (
                <ChoiceRow
                  label="Tournament format"
                  options={formats}
                  value={mode}
                  onChange={setMode}
                />
              )}
              <ChoiceRow
                label={formats ? 'Games per matchup' : 'Number of games'}
                options={counts.map(n => ({ id: n, name: n }))}
                value={games}
                onChange={setGames}
              />
            </fieldset>
            {!formats && (
              <div className="bot-lineup" aria-hidden="true">
                {COMPETITIVE_ROSTER.map(
                  (bot, id) =>
                    selected.has(bot.id) && (
                      <SeatBadge key={bot.id} id={id} colorBlind={colorBlind} />
                    )
                )}
              </div>
            )}
            {error && (
              <p className="hub-error" role="alert">
                {error}
              </p>
            )}
            {running ? (
              <div className="bot-progress">
                <span>
                  {progress} of {total} {total === 1 ? 'game' : 'games'} completed
                </span>
                <progress aria-label="Games completed" value={progress} max={total} />
              </div>
            ) : (
              <p className="bot-summary">
                <TableIcon name={mode === 'single-elimination' ? 'swords' : 'roll'} />
                {mode === 'single-elimination' ? 'Head to head' : `${selected.size} bots per game`}
                {' · '}
                {total} {total === 1 ? 'game' : 'games'}
              </p>
            )}
            <button
              className={`tt-button bot-start${running ? '' : ' tt-gold'}`}
              type="button"
              ref={launch}
              onClick={run}
            >
              {running ? 'Stop' : action}
              <TableIcon name={running ? 'clear' : 'next'} />
            </button>
          </section>
        </div>
      )}
    </MenuScreen>
  );
}
