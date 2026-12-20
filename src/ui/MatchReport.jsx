/**
 * The finished journal's campaign stats and territory chart.
 *
 * @module ui/MatchReport
 */

/**
 * @param {Object} props
 * @param {Object} props.journal - store.matchJournal (only rendered once finished)
 * @param {Object} [props.daily] - store.dailyChallenge, when this was a daily
 * @param {Object} [props.dailyResult] - store.dailyResult, when this was a daily
 */
export function MatchReport({ journal, daily, dailyResult }) {
  if (!journal?.finished) return null;
  const { points, turns, captures, attacks, peakTerritories, peakIncome } = journal;
  const first = points[0].territories;
  const last = points.at(-1).territories;
  const maxTurn = Math.max(1, points.at(-1).turn);
  const maxLand = Math.max(1, peakTerritories);
  const coordinates = points.map(({ turn, territories }) => ({
    x: (turn / maxTurn) * 400,
    y: 60 - (territories / maxLand) * 52,
  }));
  const line = coordinates.map(({ x, y }) => `${x},${y}`).join(' ');
  const end = coordinates.at(-1);
  const chartLabel = `Your territory after each of your turns: started with ${first}, peaked at ${peakTerritories}, finished with ${last}.`;

  return (
    <section className="dw-report" aria-labelledby="dw-report-title">
      <div className="dw-report-head">
        <h2 id="dw-report-title">Your campaign</h2>
        <span>{attacks ? `${captures} of ${attacks} attacks won` : 'No attacks made'}</span>
      </div>
      <dl>
        <div>
          <dt>Your turns</dt>
          <dd>{turns}</dd>
        </div>
        <div>
          <dt>Most land held</dt>
          <dd>{peakTerritories}</dd>
        </div>
        {/* No `+`, matching the supply panel: in this game `+N` means the
            stockpile waiting to be spent (the HUD chip), and this is a count
            of dice a group earned. One sign, one meaning. */}
        <div>
          <dt>Most reinforcements</dt>
          <dd>{peakIncome}</dd>
        </div>
      </dl>
      <figure>
        <svg viewBox="0 0 400 68" role="img" aria-label={chartLabel} preserveAspectRatio="none">
          <path
            d="M0 8H400M0 34H400M0 60H400"
            stroke="currentColor"
            strokeDasharray="4 5"
            opacity=".24"
          />
          <polygon points={`0,60 ${line} ${end.x},60`} fill="currentColor" opacity=".12" />
          <polyline
            points={line}
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            vectorEffect="non-scaling-stroke"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {/* The end marker also makes a zero-turn finish visible. */}
          <circle cx={end.x} cy={end.y} r="3.5" fill="currentColor" />
        </svg>
        <figcaption>
          <span>Land after each of your turns</span>
          <span>
            {first} → {last}
          </span>
        </figcaption>
      </figure>
      {/* The practice/scored verdict is the game-over screen's own line, right
          under this card; what belongs here is the note about the board — and,
          when it applies, the one thing that changes what the result means. */}
      {daily && (dailyResult?.available === false || dailyResult?.official) && (
        <p className="dw-report-note">
          {dailyResult.available === false
            ? 'This result could not be saved in your browser.'
            : 'Everyone plays the same board and the same dice today.'}
        </p>
      )}
    </section>
  );
}
