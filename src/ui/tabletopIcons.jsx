import { PLAYER_COLORS_CSS, COLORBLIND_PLAYER_COLORS_CSS } from '../renderer/constants.js';

const GLYPHS = {
  devices:
    'M10 17H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v1M8 17v4m-3 0h5M15 9h5q2 0 2 2v9q0 2-2 2h-5q-2 0-2-2v-9q0-2 2-2ZM17 19h1',
  sliders:
    'M3 7h5m5 0h8M3 17h9m5 0h4M13 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0M17 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0',
  book: 'M12 6c-3-2-6-2-10-1v14c4-1 7-1 10 1 3-2 6-2 10-1V5c-4-1-7-1-10 1Zm0 0v14',
  home: 'm2 11 10-9 10 9M5 10v11h5v-7h4v7h5V10',
  trophy:
    'M6 3h12v5a6 6 0 1 1-12 0ZM6 5H2c0 5 2 7 5.5 7M18 5h4c0 5-2 7-5.5 7M12 14v4m-4 3h8m-6 0 2-3 2 3',
  podium: 'M2 21V10h6v11Zm6 0V3h8v18Zm8 0v-8h6v8Z',
  check: 'm5 12 4.5 4.5L19 7',
  external: 'M13 4h7v7M20 4 10 14m-1-9H4v15h15v-5',
  clear: 'M6 6l12 12M18 6 6 18',
  next: 'M4 12h15m-6-6 6 6-6 6',
  back: 'M20 12H4m7-7-7 7 7 7',
  refresh: 'M20 10a8.2 8.2 0 0 0-14-3L3 10m0-6v6h6M4 14a8.2 8.2 0 0 0 14 3l3-3m0 6v-6h-6',
  calendar:
    'M6 5h12a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3ZM3 10h18M8 3v4m8-4v4m-8 8h1m3 0h1m3 0h1',
  chevron: 'm9 5 7 7-7 7',
  end: 'M3 12h12m-6-6 6 6-6 6M20 5v14',
  link: 'm10.1 13.9 3.8-3.8m-5 -2.7 2-2a5.5 5.5 0 0 1 7.8 7.8l-2 2m-1.6 1.5-2 2a5.5 5.5 0 1 1-7.8-7.8l2-2',
  eye: 'M2 12c4-9 16-9 20 0-4 9-16 9-20 0ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  swords:
    'M3 3h4l13 13-4 4L3 7zM3 3l13 13m-3 3 6-6m-1 5 4 4M3 21l4-4M4 13l7 7M16 4l5-1-1 5-4 4M11 15l-3 3-2-2 3-3',
  target: 'M19 12a7 7 0 1 1-14 0 7 7 0 1 1 14 0M12 2v5m0 10v5M2 12h5m10 0h5',
  roll: 'M12 3.5l7.5 1.3q2.5.5 2 3L20 16',
  flag: 'M5 21V4m0 0c6-4 8 4 15 0v10c-7 4-9-4-15 0',
  bolt: 'm14 2-11 12h8l-1 8 11-13h-8Z',
  crown: 'm2 6 5 4 5-7 5 7 5-4-3 10H5ZM6 20h12',
  shield: 'M12 2 3.5 6v6c0 5 5 8 8.5 10 3.5-2 8.5-5 8.5-10V6Z',
  star: 'M12 2l3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1Z',
  heart: 'M12 21 3 12C-2 5 7 0 12 7 17 0 26 5 21 12Z',
  moon: 'M13 2a10 10 0 1 0 9 13A9 9 0 0 1 13 2Z',
  peaks: 'm2 19 7-14 4 7 3-4 6 11z',
};

const BADGES = ['flag', 'bolt', 'crown', 'shield', 'star', 'heart', 'moon', 'peaks'];

export function TableIcon({ name }) {
  return (
    <svg
      className="tt-icon"
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      stroke-width="2.1"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path d={GLYPHS[name]} fill={BADGES.includes(name) ? 'currentColor' : 'none'} />
      {name === 'shield' && <path d="m8.5 12 2.2 2.2 4.6-5" stroke="var(--seat)" />}
      {name === 'roll' && (
        <g transform="rotate(-15 12 12)">
          <rect x="2" y="6" width="14" height="14" rx="3" />
          <path stroke-width="2.7" d="M6 10h.01M9 13h.01M12 16h.01" />
        </g>
      )}
    </svg>
  );
}

export function seatColor(id, colorBlind) {
  return (colorBlind ? COLORBLIND_PLAYER_COLORS_CSS : PLAYER_COLORS_CSS)[
    id % PLAYER_COLORS_CSS.length
  ];
}

// In a bot competition the symbol identifies the bot, while the board
// palette always follows the seat it was dealt in this particular match.
export function SeatBadge({ id, colorBlind, symbol = id }) {
  const index = id % BADGES.length;
  return (
    <span
      className="tt-badge"
      aria-hidden="true"
      style={{
        '--seat': seatColor(id, colorBlind),
        color: colorBlind && (index === 0 || index === 7) ? '#fffaf0' : '#261c3e',
      }}
    >
      <TableIcon name={BADGES[symbol % BADGES.length] ?? 'roll'} />
    </span>
  );
}
