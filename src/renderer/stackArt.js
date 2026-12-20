/**
 * The board, Settings and the attack preview use the same Blender renders.
 * All coordinates are relative to the center of the visible piece.
 */
import { PLAYER_COLORS_CSS, COLORBLIND_PLAYER_COLORS_CSS } from './constants.js';
import {
  BACK_COLUMNS,
  COLUMN_LIMIT,
  DIE_WIDTH,
  RISE,
  SHADOW,
  SINGLE_HEIGHT,
  SINGLE_WIDTH,
} from './stackLayout.js';
import sheetURL from './board-dice.webp';

export { sheetURL };
// scripts/render-dice.py draws three views per palette, one column per seat.
export const SHEET_COLUMNS = PLAYER_COLORS_CSS.length;
export const SHEET_ROWS = 6;
const VIEWS = { stacks: 0, angled: 1, 'face-on': 2 };
export const STACK_BOX = { x: -25, y: -34, width: 52, height: 72 };

// Projected dimensions of the orthographic die, excluding transparent pixels.
const DIE = 20;
const ART_SCALE = DIE / DIE_WIDTH;
const PITCH = RISE * ART_SCALE;

const SHADES = [
  { front: '#7044ce', ink: '#493181' },
  { front: '#cf4037', ink: '#913128' },
  { front: '#b45e06', ink: '#85500e' },
  { front: '#0d816d', ink: '#0c6056' },
  { front: '#2674b3', ink: '#194d79' },
  { front: '#c84092', ink: '#7a2861' },
  { front: '#598021', ink: '#3a5b19' },
  { front: '#a7613d', ink: '#573525' },
];

// Keep the Wong hues, lifting the dark lids so the pips remain visible.
const WONG_SHADES = [
  { front: '#065886', ink: '#05395d', top: '#409ccc' },
  { front: '#ae5d05', ink: '#7e4404' },
  { front: '#087257', ink: '#084734', top: '#2bbf94' },
  { front: '#91710a', ink: '#745b05' },
  { front: '#a44979', ink: '#662049' },
  { front: '#2078a4', ink: '#155172', top: '#7dcfff' },
  { front: '#ac4000', ink: '#682300', top: '#fa812f' },
  { front: '#424153', ink: '#151423', top: '#ced0dc' },
];

export function stackColors(owner, colorBlind) {
  // Online replays can have more seats than the palette. Match the land.
  const index = owner % PLAYER_COLORS_CSS.length;
  return colorBlind
    ? { top: COLORBLIND_PLAYER_COLORS_CSS[index], ...WONG_SHADES[index] }
    : { top: PLAYER_COLORS_CSS[index], ...SHADES[index] };
}

/** Keep the crop centered. The renderer anchors it by the front bottom die. */
function columns(count, index) {
  const front = Math.min(count, COLUMN_LIMIT);
  const back = count - front;
  if (!back) return [{ x: 0, y: ((front - 1) * PITCH) / 2, count }];
  const offset = BACK_COLUMNS[index];
  const x = (offset.x * ART_SCALE) / 2;
  const up = offset.y * ART_SCALE;
  const y = Math.max((front - 1) * PITCH, (back - 1) * PITCH + up) / 2;
  return [
    { x: -x, y: y - up, count: back },
    { x, y, count: front },
  ];
}

export function stackArt(count, owner, colorBlind, mode, index = 0) {
  const stacked = mode === 'stacks';
  const angled = mode === 'angled';
  const unit = stacked ? DIE : SINGLE_WIDTH;
  const bases = columns(stacked ? count : 1, index);
  const base = bases.at(-1);
  const { top, ink } = stackColors(owner, colorBlind);
  return {
    unit,
    base,
    width: unit + 2 * base.x,
    height: stacked ? 22.5 + base.y * 2 : SINGLE_HEIGHT,
    col: owner % SHEET_COLUMNS,
    row: mode === 'number' ? null : VIEWS[mode] + (colorBlind ? 3 : 0),
    // Include the transparent margin around each view in the square crop.
    size: stacked ? 24.35 : angled ? 46.8 : 56.25,
    shadows: bases.map(({ x, y }) => ({
      x: x + SHADOW.x * unit,
      y: y + SHADOW.y * unit,
      rx: SHADOW.rx * unit,
      ry: SHADOW.ry * unit,
    })),
    tiles:
      mode === 'number'
        ? []
        : bases.flatMap(({ x, y, count: n }) =>
            Array.from({ length: n }, (_, i) => ({ x, y: y - i * PITCH }))
          ),
    badge: mode === 'number' ? { fill: ink, stroke: top } : null,
    // Match the slope of the front edge of the angled die. The face-on
    // view and the plain number badge are both centered and level.
    label: stacked
      ? null
      : {
          x: angled ? -5.15 : 0,
          y: angled ? 13.2 : 8.6,
          slope: angled ? 0.13 : 0,
          size: 25.3,
          fill: '#ffffff',
          stroke: ink,
        },
  };
}
