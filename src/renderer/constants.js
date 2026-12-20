/**
 * Renderer Constants
 *
 * Visual constants for PixiJS rendering — colors, sizes, layout.
 *
 * @module renderer/constants
 */

/** The same seat order is used by the board, setup, replay and turn tracker. */
export const PLAYER_COLORS = [
  0xb294ff, 0xff826e, 0xffcc55, 0x52d9b6, 0x71c6ff, 0xf892c6, 0xc0dd66, 0xdba27d,
];

const cssColor = color => `#${color.toString(16).padStart(6, '0')}`;
export const PLAYER_COLORS_CSS = PLAYER_COLORS.map(cssColor);

export const PLAYER_COLOR_NAMES = [
  'Lavender',
  'Coral',
  'Amber',
  'Teal',
  'Sky blue',
  'Pink',
  'Lime',
  'Copper',
];

/**
 * Color-blind safe player palette (Wong palette).
 * Designed to be distinguishable by users with color vision deficiencies.
 */
export const COLORBLIND_PLAYER_COLORS = [
  0x0072b2, // Blue
  0xe69f00, // Orange
  0x009e73, // Teal
  0xf0e442, // Yellow
  0xcc79a7, // Pink
  0x56b4e9, // Sky blue
  0xd55e00, // Vermillion
  0x000000, // Black
];

/** Color-blind safe palette as CSS hex strings. */
export const COLORBLIND_PLAYER_COLORS_CSS = COLORBLIND_PLAYER_COLORS.map(cssColor);

/** Human-readable names for the color-blind palette, indexed alike. */
export const COLORBLIND_PLAYER_COLOR_NAMES = [
  'Blue',
  'Orange',
  'Teal',
  'Yellow',
  'Pink',
  'Sky blue',
  'Vermillion',
  'Black',
];

/** Territory border color. */
export const BORDER_COLOR = 0x181635;

/** Territory border line width (before scaling). */
export const BORDER_WIDTH = 3;

/** Base canvas dimensions (before responsive scaling). */
export const BASE_WIDTH = 840;
export const BASE_HEIGHT = 840;

/** Matching vertical margins for the board where no map slot is set (bot hubs, game over). */
export const HUD_BAR_HEIGHT = 50;

/** Hex cell pixel dimensions (before scaling). */
export const CELL_WIDTH = 27;
export const CELL_HEIGHT = 18;

/** Minimum top margin for the map (the map centers in the band below it). */
export const MAP_TOP_MARGIN = 50;

/** Background color for the canvas. */
export const BG_COLOR = 0x1a1a2e;

/**
 * Small inset for hex vertex positions.
 * In the legacy code this is `3 * scale`, but since we apply scaling via
 * the container transform, we store the unscaled value here.
 */
export const HEX_INSET = 3;

/**
 * Hex vertex offsets relative to a cell's top-left corner.
 *
 * Indexed by direction (0-5, with index 6 == index 0 for wraparound).
 * These produce the pointy-side-up hex shape used in the original game.
 *
 *   ax[d], ay[d] = pixel offset of vertex at direction d
 *
 * The legacy code defines these as:
 *   ax = [w/2, w, w, w/2, 0, 0, w/2]
 *   ay = [-s, s, h-s, h+s, h-s, s, -s]
 *
 * where w = CELL_WIDTH, h = CELL_HEIGHT, s = HEX_INSET.
 */
export const HEX_VERTEX_X = [
  CELL_WIDTH / 2,
  CELL_WIDTH,
  CELL_WIDTH,
  CELL_WIDTH / 2,
  0,
  0,
  CELL_WIDTH / 2, // wrap
];

export const HEX_VERTEX_Y = [
  -HEX_INSET,
  HEX_INSET,
  CELL_HEIGHT - HEX_INSET,
  CELL_HEIGHT + HEX_INSET,
  CELL_HEIGHT - HEX_INSET,
  HEX_INSET,
  -HEX_INSET, // wrap
];
