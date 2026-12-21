import { useState } from 'preact/hooks';
import { SeatBadge, TableIcon } from './tabletopIcons.jsx';
import { competitorIndex } from '../arena/competitiveRoster.js';
import './leaderboard.css';

export function flagBadgeText(f) {
  if (f.errors > 0) return `⚠ ${f.errors} error turn${f.errors === 1 ? '' : 's'}`;
  if (f.invalidMoves > 0)
    return `⚠ ${f.invalidMoves} invalid move${f.invalidMoves === 1 ? '' : 's'}`;
  return '⚠ unreliable';
}

const COLUMNS = [
  { key: 'name', label: 'Bot' },
  { key: 'points', label: 'Pts', title: 'Points' },
  { key: 'elo', label: 'ELO', title: 'Elo rating' },
  { key: 'wins', label: 'W', title: 'Wins' },
  { key: 'gamesPlayed', label: 'GP', title: 'Games played' },
  { key: 'winRate', label: 'Win%', title: 'Win rate' },
  { key: 'avgPlacement', label: 'Avg place', title: 'Average placement', derived: true },
  { key: 'attackWinRate', label: 'Atk%', title: 'Attack win rate', derived: true },
];

function BotName({ bot, flag, colorBlind }) {
  return (
    <div className="lb-name">
      {bot.badge < 0 ? (
        <span className="tt-badge lb-guest" aria-hidden="true">
          <TableIcon name="roll" />
        </span>
      ) : (
        <SeatBadge id={bot.badge} colorBlind={colorBlind} />
      )}
      <span>
        {bot.name}
        {flag && (
          <span
            className="lb-flag"
            title="This bot failed on most of its turns, so its win rate and rating may be unreliable."
          >
            {flagBadgeText(flag)}
          </span>
        )}
      </span>
    </div>
  );
}

function compare(a, b, key) {
  return key === 'name' ? a.name.localeCompare(b.name) : a[key] - b[key];
}

function formatStat(bot, key) {
  if (key === 'winRate' || key === 'attackWinRate') return `${(bot[key] * 100).toFixed(1)}%`;
  return bot[key];
}

/** Arena and online ratings rank by Elo. Tournaments score points first,
 * with Elo breaking ties. Keep ranks and badges stable when re-sorting. */
export function Leaderboard({ bots, flagged = [], colorBlind }) {
  const [sort, setSort] = useState(null);
  if (!bots?.length) return null;

  const primary = bots[0].points != null ? 'points' : 'elo';
  const { key, ascending } = sort ?? { key: primary, ascending: false };
  const flags = new Map(flagged.map(f => [f.name, f]));
  const rows = bots.map(bot => ({
    ...bot,
    badge: competitorIndex(bot.name),
    winRate: bot.gamesPlayed ? bot.wins / bot.gamesPlayed : 0,
  }));
  rows.sort((a, b) => b[primary] - a[primary] || b.elo - a.elo);
  rows.forEach((bot, i) => {
    bot.rank = i + 1;
  });
  if (sort) rows.sort((a, b) => compare(a, b, key) * (ascending ? 1 : -1));

  // Tournament standings have no placement or attack rates. Omit columns
  // where a measurement is missing instead of inventing a score.
  const columns = COLUMNS.filter(col => rows.every(bot => bot[col.key] != null));
  const active = columns.find(col => col.key === key);
  function toggle(column) {
    setSort({
      key: column,
      ascending: column === key ? !ascending : column === 'name' || column === 'avgPlacement',
    });
  }

  return (
    <div className="lb-standings">
      {active?.derived && (
        <button type="button" className="lb-order" onClick={() => setSort(null)}>
          Sorted by {active.title.toLowerCase()} {ascending ? '▲' : '▼'} · Reset
        </button>
      )}
      <div className="dw-lb-scroll">
        <table aria-label="Bot standings">
          <thead>
            <tr>
              <th scope="col" aria-label="Rank">
                #
              </th>
              {columns.map(col => (
                <th
                  key={col.key}
                  scope="col"
                  className={col.derived ? 'dw-lb-derived' : undefined}
                  aria-sort={col.key === key ? (ascending ? 'ascending' : 'descending') : undefined}
                >
                  <button type="button" title={col.title} onClick={() => toggle(col.key)}>
                    {col.label}
                    {/* The abbreviation stays first in the name, so a voice-control user
                      can say what they see; the expansion follows it (WCAG 2.5.3, #253). */}
                    {col.title && <span className="sr-only">, {col.title}</span>}
                    {col.key === key && <span aria-hidden="true">{ascending ? ' ▲' : ' ▼'}</span>}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(bot => (
              <tr key={bot.name} className={flags.has(bot.name) ? 'lb-flagged' : undefined}>
                <td>
                  <span className="lb-rank" data-rank={bot.rank}>
                    {bot.rank}
                  </span>
                </td>
                {columns.map(col => (
                  <td key={col.key} className={col.derived ? 'dw-lb-derived' : undefined}>
                    {col.key === 'name' ? (
                      <BotName bot={bot} flag={flags.get(bot.name)} colorBlind={colorBlind} />
                    ) : (
                      formatStat(bot, col.key)
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
