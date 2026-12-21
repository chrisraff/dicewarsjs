import {
  DEFAULT_MAP_SIZE,
  resolveMapSize,
  LUCK_LEVELS,
  DEFAULT_LUCK,
  resolveLuck,
  luckToHandicap,
} from '../../src/utils/config.js';
import { createGame } from '../../src/engine/GameRunner.js';

afterEach(() => vi.restoreAllMocks());

it('keeps the original medium board and supports eight players on every preset', () => {
  expect(DEFAULT_MAP_SIZE).toBe('medium');
  for (const [size, mapWidth, mapHeight, maxAreas] of [
    ['small', 20, 24, 20],
    ['medium', 28, 32, 32],
    ['large', 36, 40, 48],
  ]) {
    const preset = resolveMapSize(size);
    expect(preset).toEqual({ mapWidth, mapHeight, maxAreas });
    const game = createGame({ ...preset, playerCount: 8, seed: 42 });
    expect(game.players.every(p => p.territoryCount > 0)).toBe(true);
  }
});

it('uses the default board for stale setup values and inherited keys', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  for (const value of ['huge', null, undefined, 'constructor', '__proto__']) {
    expect(resolveMapSize(value)).toBe(resolveMapSize(DEFAULT_MAP_SIZE));
  }
  expect(warn).toHaveBeenCalled();
});

it('allows the persisted luck levels only for a human playing Custom', () => {
  expect(LUCK_LEVELS.map(l => [l.id, l.name])).toEqual([
    [0, 'Normal'],
    [1, 'Lucky'],
    [2, 'Very lucky'],
  ]);
  expect(resolveLuck('custom', undefined)).toBe(DEFAULT_LUCK);
  for (const level of [0, 1, 2]) {
    for (const mode of ['easy', 'standard', 'hard', undefined])
      expect(resolveLuck(mode, level)).toBe(0);
    expect(luckToHandicap(level, null)).toBeNull();
    const handicap = luckToHandicap(resolveLuck('custom', level), 2);
    expect(handicap).toEqual(level ? { playerId: 2, level } : null);
    expect(createGame({ seed: 42, handicap }).config.handicap).toEqual(handicap);
  }
});

it('rejects unknown levels and malformed human seats', () => {
  for (const bad of [3, '1', 1.5, -1, undefined, NaN]) {
    expect(() => luckToHandicap(bad, 0)).toThrow(/unknown luck level/);
  }
  for (const seat of [-1, '0', 1.5, undefined])
    expect(() => luckToHandicap(1, seat)).toThrow(/playerId/);
});
