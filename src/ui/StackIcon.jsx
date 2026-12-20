import { SHEET_COLUMNS, SHEET_ROWS, sheetURL, stackArt } from '../renderer/stackArt.js';

/** Decorative piece. The surrounding control or matchup supplies its accessible name. */
export function StackIcon({ count, owner, colorBlind = false, mode = 'angled' }) {
  const { shadows, tiles, row, col, size, badge, label, height } = stackArt(
    count,
    owner,
    colorBlind,
    mode
  );
  const span = Math.max(44, height + 6);
  return (
    <svg aria-hidden="true" viewBox={`${-span / 2} ${2 - span / 2} ${span} ${span}`}>
      {shadows.map(({ x, y, rx, ry }) => (
        <ellipse cx={x} cy={y} rx={rx} ry={ry} fill="#190834" opacity="0.32" />
      ))}
      {tiles.map(({ x, y }) => (
        <svg
          x={x - size / 2}
          y={y - size / 2}
          width={size}
          height={size}
          viewBox={`${col} ${row} 1 1`}
          overflow="hidden"
        >
          <image href={sheetURL} width={SHEET_COLUMNS} height={SHEET_ROWS} />
        </svg>
      ))}
      {badge && <circle r="17" fill={badge.fill} stroke={badge.stroke} stroke-width="3" />}
      {label && (
        <text
          transform={`matrix(1 ${label.slope} 0 1 ${label.x} ${label.y})`}
          font-family="Lilita One, sans-serif"
          font-size={label.size}
          font-weight="400"
          text-anchor="middle"
          paint-order="stroke"
          fill={label.fill}
          stroke={label.stroke}
          stroke-linejoin="round"
          stroke-width="2.7"
        >
          {count}
        </text>
      )}
    </svg>
  );
}
