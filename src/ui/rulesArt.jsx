/**
 * Rules Diagrams
 *
 * The five inline SVG figures that ride alongside the copy in RulesModal — a
 * picture of each rule so a playtester can skim the modal without reading it
 * end to end.
 *
 * Everything is line art in `currentColor` plus `var(--lilac)` for "yours",
 * so the figures re-theme with the rest of the UI instead of carrying baked-in
 * colors (the caller sets the ambient color; see `.dw-rules-fig`). Territories
 * are drawn as flat-top hexes with the dice count written inside — the board's
 * own "numbers" dice display — and dice as pipped rounded squares.
 *
 * Note SVG presentation attributes are spelled kebab-case (`stroke-width`, not
 * `strokeWidth`): Preact passes attribute names straight to setAttribute for
 * SVG-namespaced elements, and SVG attribute names are case-sensitive, so a
 * camelCase prop silently does nothing.
 *
 * @module ui/rulesArt
 */

/** Circumradius of every hex in these figures. */
const HEX_R = 13;

/**
 * Flat-top hexagon outline: six vertices stepped 60° around (cx, cy).
 * Flat-top neighbours therefore sit 1.5r apart across and √3·r apart down.
 */
function hexPoints(cx, cy, r) {
  const pts = [];
  for (let i = 0; i < 6; i += 1) {
    const angle = (Math.PI / 180) * 60 * i;
    pts.push(`${(cx + r * Math.cos(angle)).toFixed(1)},${(cy + r * Math.sin(angle)).toFixed(1)}`);
  }
  return pts.join(' ');
}

/**
 * One territory.
 *
 * @param {Object} props
 * @param {number} props.cx
 * @param {number} props.cy
 * @param {boolean} [props.mine] - Filled in the accent (yours) rather than muted
 * @param {number|string|null} [props.dice] - Dice count written inside, if any
 * @param {number} [props.fade] - Fill opacity override (a territory that doesn't count)
 * @param {boolean} [props.dashed] - Dashed outline: not taken yet
 */
function Hex({ cx, cy, mine = false, dice = null, fade = null, dashed = false }) {
  const fillOpacity = fade === null ? (mine ? 0.85 : 0.16) : fade;
  return (
    <g>
      <polygon
        points={hexPoints(cx, cy, HEX_R)}
        fill={mine ? 'var(--lilac)' : 'currentColor'}
        fill-opacity={fillOpacity}
        stroke={dashed ? 'var(--lilac)' : 'currentColor'}
        stroke-width="1.3"
        stroke-opacity="0.75"
        stroke-dasharray={dashed ? '4 3' : undefined}
      />
      {dice !== null && (
        <text
          x={cx}
          y={cy + 4.6}
          text-anchor="middle"
          font-size="13"
          fill={mine ? 'var(--ui-table-base)' : 'currentColor'}
        >
          {dice}
        </text>
      )}
    </g>
  );
}

/** Pip positions per face, on a −1…1 grid centred on the die. */
const PIPS = {
  1: [[0, 0]],
  2: [
    [-1, -1],
    [1, 1],
  ],
  3: [
    [-1, -1],
    [0, 0],
    [1, 1],
  ],
  4: [
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
  ],
  5: [
    [-1, -1],
    [1, -1],
    [0, 0],
    [-1, 1],
    [1, 1],
  ],
  6: [
    [-1, -1],
    [1, -1],
    [-1, 0],
    [1, 0],
    [-1, 1],
    [1, 1],
  ],
};

/**
 * One rolled die: outlined square plus pips, all in the ambient color.
 *
 * @param {Object} props
 * @param {number} props.x - Left edge
 * @param {number} props.y - Top edge
 * @param {number} props.face - 1–6
 * @param {number} [props.size]
 */
function Die({ x, y, face, size = 14 }) {
  const mid = size / 2;
  const step = size * 0.26;
  return (
    <g>
      <rect
        x={x}
        y={y}
        width={size}
        height={size}
        rx={size * 0.22}
        fill="currentColor"
        fill-opacity="0.1"
        stroke="currentColor"
        stroke-width="1.3"
      />
      {PIPS[face].map(([ux, uy]) => (
        <circle
          key={`${ux},${uy}`}
          cx={x + mid + ux * step}
          cy={y + mid + uy * step}
          r={size * 0.085}
          fill="currentColor"
        />
      ))}
    </g>
  );
}

/** Shared frame: every figure is drawn on the same 132×76 stage. */
function Figure({ children }) {
  return (
    <svg viewBox="0 0 132 76" aria-hidden="true" focusable="false">
      {children}
    </svg>
  );
}

/** Goal: a board that is all yours bar the one territory still to take. */
export function GoalFigure() {
  return (
    <Figure>
      <Hex cx={46.5} cy={26.7} mine />
      <Hex cx={46.5} cy={49.3} mine />
      <Hex cx={66} cy={15.5} mine />
      <Hex cx={66} cy={38} mine />
      <Hex cx={66} cy={60.5} mine />
      <Hex cx={85.5} cy={26.7} mine />
      <Hex cx={85.5} cy={49.3} dashed />
    </Figure>
  );
}

/** The same attack runs through the preview, battle and connection figures. */
function AttackArrow() {
  return (
    <path
      d="M46 21 H86 M78 14 L86 21 L78 28"
      fill="none"
      stroke="currentColor"
      stroke-width="3"
      stroke-linecap="round"
      stroke-linejoin="round"
    />
  );
}

/** A 3 vs 2 preview with fair dice, as in the example on the card. */
export function AttackFigure() {
  const percent = 78;
  return (
    <Figure>
      <Hex cx={26} cy={21} mine dice="3" />
      <AttackArrow />
      <Hex cx={106} cy={21} dice="2" />
      <text x="66" y="50" text-anchor="middle" font-size="18" fill="currentColor">
        {percent}%
      </text>
      <rect x="16" y="58" width="100" height="8" rx="4" fill="currentColor" fill-opacity="0.25" />
      <rect x="16" y="58" width={percent} height="8" rx="4" fill="var(--lilac)" />
    </Figure>
  );
}

/** Battle with fair dice. The higher total wins. */
export function BattleFigure() {
  const label = (x, text) => (
    <text x={x} y={17} text-anchor="middle" font-size="10.5" letter-spacing="1" fill="currentColor">
      {text}
    </text>
  );
  const total = (x, text, accent) => (
    <text
      x={x}
      y={56}
      text-anchor="middle"
      font-size="15"
      fill={accent ? 'var(--lilac)' : 'currentColor'}
    >
      {text}
    </text>
  );
  return (
    <Figure>
      <g color="var(--lilac)">
        {label(41, 'YOU')}
        <Die x={16} y={24} face={5} />
        <Die x={33} y={24} face={3} />
        <Die x={50} y={24} face={4} />
      </g>
      {total(41, '12', true)}
      <text x={74} y={38} text-anchor="middle" font-size="17" fill="currentColor">
        &gt;
      </text>
      {label(99.5, 'THEM')}
      <Die x={84} y={24} face={6} />
      <Die x={101} y={24} face={4} />
      {total(99.5, '10', false)}
    </Figure>
  );
}

/** Reinforce: new dice come from the biggest connected group, not the total. */
export function ReinforceFigure() {
  return (
    <Figure>
      <Hex cx={32} cy={32} mine />
      <Hex cx={51.5} cy={20.7} mine />
      <Hex cx={51.5} cy={43.3} mine />
      <Hex cx={71} cy={32} mine />
      {/* Yours too, but cut off from the group — it adds nothing to the count. */}
      <Hex cx={110} cy={32} mine fade={0.3} />
      <text x={51.5} y={70} text-anchor="middle" font-size="16" fill="var(--lilac)">
        +4
      </text>
    </Figure>
  );
}

/** A capture would connect the two lands on the left to the isolated one on the right. */
export function TipsFigure() {
  return (
    <Figure>
      <g fill="none" stroke="var(--lilac)" stroke-linecap="round">
        <path d="M26 32 V50" stroke-width="3" />
        <path d="M106 38 V50" stroke-width="3" stroke-dasharray="3 5" />
        <polygon points={hexPoints(106, 21, 18)} stroke-width="2.4" stroke-dasharray="0.6 5.4" />
      </g>
      <Hex cx={26} cy={21} mine />
      <AttackArrow />
      <Hex cx={106} cy={21} />
      <Hex cx={26} cy={61} mine />
      <Hex cx={106} cy={61} mine />
    </Figure>
  );
}
