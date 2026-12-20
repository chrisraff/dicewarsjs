import { winProbability } from '../../src/ai/diceOdds.js';
import {
  findLargestConnectedGroup,
  GAME_PHASES,
  getValidMoves,
  MAX_HANDICAP_LEVEL,
  resolveBattle,
} from '../../src/engine/index.js';
import {
  formatWinChance,
  getAttackPreview,
  getLargestGroup,
} from '../../src/game/attackPreview.js';
import { crossroads } from '../helpers/tabletop.js';

function duel(attackerDice, defenderDice, handicap = null) {
  return {
    config: { handicap },
    turnOrder: [0, 1],
    currentPlayerIndex: 1,
    areas: [
      null,
      { size: 1, owner: 1, dice: attackerDice, neighborAreaIds: [2] },
      { size: 1, owner: 0, dice: defenderDice, neighborAreaIds: [1] },
    ],
  };
}

describe('getAttackPreview', () => {
  it('only previews a legal attack for the current player', () => {
    const state = crossroads();
    expect(getAttackPreview(null, 1, 16)).toBeNull();
    expect(getAttackPreview(state, null, 16)).toBeNull();
    expect(getAttackPreview(state, 1, 0)).toBeNull();
    expect(getAttackPreview(state, 16, 1)).toBeNull(); // opponent
    expect(getAttackPreview(state, 1, 6)).toBeNull(); // friendly
    expect(getAttackPreview(state, 1, 9)).toBeNull(); // not adjacent
    expect(getAttackPreview(duel(1, 1), 1, 2)).toBeNull();
    expect(getAttackPreview({ ...state, phase: GAME_PHASES.GAME_OVER }, 1, 16)).toBeNull();
  });

  it('connects each distinct neighboring group once and keeps the source tree stable', () => {
    const state = crossroads();
    const { links } = getLargestGroup(state.areas, 0);
    expect(links).toHaveLength(3);
    expect(getAttackPreview(state, 1, 16)).toEqual({
      from: 1,
      to: 16,
      attacker: 0,
      defender: 3,
      attackerDice: 4,
      defenderDice: 3,
      probability: winProbability(4, 3),
      currentReinforcements: 4,
      projectedReinforcements: 7,
      links,
      newLinks: [
        [16, 3],
        [16, 10],
      ],
    });
    expect(getAttackPreview(state, 1, 11)).toMatchObject({
      probability: winProbability(4, 2),
      projectedReinforcements: 6,
      links,
      newLinks: [[11, 10]],
    });
    expect(getAttackPreview(state, 1, 17)).toMatchObject({
      probability: winProbability(4, 1),
      projectedReinforcements: 5,
      links,
      newLinks: [],
    });
    // Territory 2 touches both 1 and 12, members of the same group.
    expect(getAttackPreview(state, 3, 2)).toMatchObject({
      projectedReinforcements: 6,
      links,
      newLinks: [[2, 1]],
    });
  });

  it('retains income from an unrelated larger group without drawing it', () => {
    expect(getAttackPreview(crossroads(), 3, 9)).toMatchObject({
      currentReinforcements: 4,
      projectedReinforcements: 4,
      links: [],
      newLinks: [[9, 10]],
    });
  });

  it('agrees with the engine for every possible capture without changing the board or reading the seed', () => {
    const state = {
      ...crossroads(),
      get rngState() {
        throw new Error('The forecast must not inspect upcoming dice rolls');
      },
    };
    const before = structuredClone(state.areas);
    for (const { from, to } of getValidMoves(state)) {
      const preview = getAttackPreview(state, from, to);
      const after = state.areas.with(to, { ...state.areas[to], owner: preview.attacker });
      expect(preview.currentReinforcements).toBe(
        findLargestConnectedGroup(state.areas, preview.attacker)
      );
      expect(preview.projectedReinforcements).toBe(
        findLargestConnectedGroup(after, preview.attacker)
      );
    }
    expect(state.areas).toEqual(before);
  });
});

describe('getLargestGroup', () => {
  it('picks the lowest id on ties and draws one tree without cycles or dead areas', () => {
    const areas = [null, [2, 3, 4], [1, 3], [1, 2], [1, 5], [4, 6], [5, 7], [6]].map(
      (neighborAreaIds, id) => ({ size: id === 4 ? 0 : 1, owner: 1, neighborAreaIds })
    );
    expect(getLargestGroup(areas, 1)).toEqual({
      ids: [1, 2, 3],
      links: [
        [1, 2],
        [1, 3],
      ],
    });
    expect(getLargestGroup(areas, 0)).toEqual({ ids: [], links: [] });
  });
});

describe('battle odds', () => {
  it.each([
    [1, 1],
    [1, 2],
    [0, 1],
    [0, 2],
  ])(
    'matches every possible engine roll for a 2v1 with player %i at luck %i',
    (playerId, level) => {
      const state = duel(2, 1, { playerId, level });
      const options = playerId === 1 ? { attackerAdvantage: level } : { defenderAdvantage: level };
      const outcomes = 6 ** (3 + level);
      let wins = 0;
      for (let roll = 0; roll < outcomes; roll++) {
        // Base-six digits supply every ordered sequence of face values once.
        let digits = roll;
        const rng = {
          nextInt() {
            const face = (digits % 6) + 1;
            digits = Math.floor(digits / 6);
            return face;
          },
        };
        if (resolveBattle(2, 1, rng, options).success) wins++;
      }
      expect(getAttackPreview(state, 1, 2).probability).toBe(wins / outcomes);
    }
  );

  it('handles maximum stacks and luck, and ignores luck on an uninvolved seat', () => {
    const odds = playerId =>
      getAttackPreview(duel(8, 8, { playerId, level: MAX_HANDICAP_LEVEL }), 1, 2).probability;
    expect(odds(1)).toBeGreaterThan(0.5);
    expect(odds(0)).toBeLessThan(0.5);
    expect(odds(2)).toBe(winProbability(8, 8));
  });

  it('distinguishes an almost certain win with maximum luck from a guaranteed win', () => {
    // Six attacking dice can still tie if every roll is a one and the defender rolls a six.
    const state = duel(6, 1, { playerId: 1, level: MAX_HANDICAP_LEVEL });
    const { probability } = getAttackPreview(state, 1, 2);
    expect(probability).toBeCloseTo(1 - 1 / 6 ** (7 + MAX_HANDICAP_LEVEL), 14);
    expect(formatWinChance(probability)).toBe('>99%');
  });

  it('reserves 0% and 100% for impossible and certain outcomes', () => {
    expect(formatWinChance(0)).toBe('0%');
    expect(formatWinChance(winProbability(2, 8))).toBe('<1%');
    expect(formatWinChance(winProbability(4, 3))).toBe('74%');
    expect(formatWinChance(winProbability(4, 2))).toBe('94%');
    expect(formatWinChance(winProbability(4, 1))).toBe('>99%');
    expect(formatWinChance(getAttackPreview(duel(7, 1), 1, 2).probability)).toBe('100%');
  });
});
