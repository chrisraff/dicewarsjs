export const DEFAULT_XMAX = 28;
export const DEFAULT_YMAX = 32;
export const DEFAULT_AREA_MAX = 32;
export const DEFAULT_PLAYER_COUNT = 7;
export const DEFAULT_DICE_PER_AREA = 3;
export const MIN_TERRITORY_SIZE = 6; // cells
export const HEX_DIRECTIONS = 6;

export const MAX_DICE = 8;
export const STOCK_MAX = 64;
export const MAX_HANDICAP_LEVEL = MAX_DICE;

export const ACTION_TYPES = Object.freeze({
  ATTACK: 'ATTACK',
  END_TURN: 'END_TURN',
});

export const GAME_PHASES = Object.freeze({
  PLAYING: 'playing',
  GAME_OVER: 'gameOver',
});

export const MAX_GAME_TURNS = 300; // Interactive play and Daily verification
export const DEFAULT_MAX_TURNS = 500; // Headless games and v3 observation turn clock
export const MAX_MOVES_PER_TURN = 100;
export const MAX_CONSECUTIVE_INVALID = 3;
