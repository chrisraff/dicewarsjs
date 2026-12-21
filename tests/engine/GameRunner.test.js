import {
  createGame,
  simulateGame,
  replayGame,
  MAX_HANDICAP_LEVEL,
} from '../../src/engine/index.js';
import { ai_example } from '../../src/ai/ai_example.js';
import { ai_default } from '../../src/ai/ai_default.js';
import { ai_defensive } from '../../src/ai/ai_defensive.js';
import { ai_adaptive } from '../../src/ai/ai_adaptive.js';

describe('createGame', () => {
  it('starts a reproducible seven-seat game with fair dice by default', () => {
    const state = createGame({ seed: 42 });
    expect(state.config.handicap).toBeNull();
    expect(state.players).toHaveLength(7);
    expect(state.areas).toHaveLength(32);
    expect(state.turnOrder).toEqual([2, 6, 4, 1, 0, 3, 5]);
    expect(state.rngState).toBe(2349757025);
    expect(state).toEqual(createGame({ seed: 42, handicap: null }));
  });

  it('copies and freezes only the handicap fields that affect replay', () => {
    const handicap = { playerId: 6, level: MAX_HANDICAP_LEVEL, extra: true };
    const lucky = createGame({ seed: 5, handicap });
    handicap.level = 0;
    expect(lucky.config.handicap).toEqual({ playerId: 6, level: MAX_HANDICAP_LEVEL });
    expect(Object.isFrozen(lucky.config)).toBe(true);
    expect(Object.isFrozen(lucky.config.handicap)).toBe(true);
    const plain = createGame({ seed: 5 });
    expect(lucky.areas).toEqual(plain.areas);
    expect(lucky.turnOrder).toEqual(plain.turnOrder);
    expect(lucky.rngState).toBe(plain.rngState);
  });

  it('rejects malformed handicaps, absent seats and excessive draw counts', () => {
    for (const handicap of [1, 'lucky', true, []]) {
      expect(() => createGame({ handicap })).toThrow(/handicap/);
    }
    const withLuck = handicap => createGame({ playerCount: 4, handicap });
    for (const playerId of [-1, 1.5, 4, undefined]) {
      expect(() => withLuck({ playerId, level: 1 })).toThrow(/playerId/);
    }
    expect(() => createGame({ handicap: { playerId: 7, level: 1 } })).toThrow(/playerId/);
    for (const level of [-1, 0, 1.5, undefined, MAX_HANDICAP_LEVEL + 1, 1e9]) {
      expect(() => withLuck({ playerId: 0, level })).toThrow(/level/);
    }
  });
});

describe('headless games', () => {
  const aiAssignments = [ai_default, ai_example, ai_adaptive, ai_defensive];
  const config = { seed: 42, playerCount: aiAssignments.length };

  it('replays a complete mixed-strategy game without rerunning any bots', () => {
    const { completed, finalState, winner, history } = simulateGame({ config, aiAssignments });
    expect(completed).toBe(true);
    expect(winner).not.toBeNull();
    expect(replayGame(createGame(config), history)).toEqual(finalState);
  });

  it('counts one callback per turn and reports truncation separately from victory', () => {
    const onTurn = vi.fn();
    const result = simulateGame({ config, aiAssignments, maxTurns: 5, seed: 12, onTurn });
    expect(result).toMatchObject({ completed: false, turnCount: 5, winner: null });
    expect(result.finalState.config.seed).toBe(12);
    expect(onTurn).toHaveBeenCalledTimes(5);
    expect(onTurn).toHaveBeenLastCalledWith(result.finalState);
  });

  it('rejects missing or invalid seats', () => {
    expect(() => simulateGame({ config })).toThrow(/aiAssignments/);
    expect(() => simulateGame({ config, aiAssignments: [ai_example] })).toThrow(/has 1 entries/);
    expect(() => simulateGame({ config, aiAssignments: Array(4).fill(null) })).toThrow(
      /No AI function/
    );
  });

  it('locates an unknown replay action', () => {
    expect(() => replayGame(createGame(config), [{ type: 'END_TURN' }, { type: 'BOGUS' }])).toThrow(
      /unknown action type.*BOGUS.*index 1/
    );
  });
});
