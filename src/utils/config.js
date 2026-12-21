import { DEFAULT_XMAX, DEFAULT_YMAX, DEFAULT_AREA_MAX } from '../engine/constants.js';

export const MAP_SIZE_PRESETS = {
  small: { mapWidth: 20, mapHeight: 24, maxAreas: 20 },
  medium: { mapWidth: DEFAULT_XMAX, mapHeight: DEFAULT_YMAX, maxAreas: DEFAULT_AREA_MAX },
  large: { mapWidth: 36, mapHeight: 40, maxAreas: 48 },
};
export const DEFAULT_MAP_SIZE = 'medium';

export function resolveMapSize(size) {
  if (Object.hasOwn(MAP_SIZE_PRESETS, size)) return MAP_SIZE_PRESETS[size];
  if (import.meta.env?.DEV) {
    console.warn(
      `resolveMapSize: unknown map size "${size}", falling back to "${DEFAULT_MAP_SIZE}".`
    );
  }
  return MAP_SIZE_PRESETS[DEFAULT_MAP_SIZE];
}

// IDs are persisted. Each level adds that many dice and drops the same number.
export const LUCK_LEVELS = [
  { id: 0, name: 'Normal', blurb: 'Fair dice. Everyone rolls the same.' },
  {
    id: 1,
    name: 'Lucky',
    blurb: 'You roll one extra die and drop the lowest, attacking and defending.',
  },
  {
    id: 2,
    name: 'Very lucky',
    blurb: 'You roll two extra dice and drop the two lowest, attacking and defending.',
  },
];
export const DEFAULT_LUCK = 0;
export const LUCK_DIFFICULTY = 'custom';

export function resolveLuck(difficulty, luck) {
  return difficulty === LUCK_DIFFICULTY ? (luck ?? DEFAULT_LUCK) : DEFAULT_LUCK;
}

export function luckToHandicap(luck, playerId) {
  if (!LUCK_LEVELS.some(level => level.id === luck)) {
    const ids = LUCK_LEVELS.map(level => level.id).join(', ');
    throw new Error(`luckToHandicap: unknown luck level ${JSON.stringify(luck)} (expected ${ids})`);
  }
  if (playerId === null) return null;
  if (!Number.isInteger(playerId) || playerId < 0) {
    throw new Error(
      `luckToHandicap: playerId must be null (no human seat) or a non-negative integer seat index, got ${JSON.stringify(playerId)}`
    );
  }
  return luck === DEFAULT_LUCK ? null : { playerId, level: luck };
}
