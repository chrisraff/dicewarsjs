import { runMatch } from '../../src/arena/matchRunner.js';
import { adaptLegacyBot } from '../../src/arena/legacyBotAdapter.js';
import { compileCustomBot } from '../../src/arena/customBotCompiler.js';
import { ai_example } from '../../src/ai/ai_example.js';
import { ai_default } from '../../src/ai/ai_default.js';
import { ai_defensive } from '../../src/ai/ai_defensive.js';

const bots = [ai_example, ai_default, ai_defensive].map(fn => ({
  name: fn.name,
  fn: adaptLegacyBot(fn),
}));

it('reports every turn including victory and attributes the final standings to the right seat', () => {
  const turns = [];
  const match = runMatch({
    bots,
    seed: 42,
    onTurn: (n, state, id, attacks) => turns.push({ n, id, attacks, phase: state.phase }),
  });
  expect(match.config).toEqual({ seed: 42, playerCount: 3 });
  expect(match.finalState.config.handicap).toBeNull();
  expect(match.winner).toBe(match.finalState.winner);
  expect(match.winnerName).toBe(bots[match.winner].name);
  expect(match.placements[0]).toBe(match.winner);
  expect([...match.placements].sort()).toEqual([0, 1, 2]);
  expect(turns).toHaveLength(match.turnCount);
  expect(turns.at(-1)).toMatchObject({ n: match.turnCount, id: match.winner, phase: 'gameOver' });
  expect(turns.at(-1).attacks).toBeGreaterThan(0);
  for (const [id, stat] of match.botStats.entries()) {
    const player = match.finalState.players[id];
    const ownTurns = turns.filter(turn => turn.id === id);
    expect(stat).toMatchObject({
      name: bots[id].name,
      playerIndex: id,
      turns: ownTurns.length,
      attacksMade: ownTurns.reduce((sum, turn) => sum + turn.attacks, 0),
      finalTerritories: player.territoryCount,
      finalDice: player.diceCount,
      placement: match.placements.indexOf(id) + 1,
      errors: 0,
      invalidMoves: 0,
      maxMovesHit: 0,
    });
    expect(stat.attacksWon).toBeLessThanOrEqual(stat.attacksMade);
  }
  expect(runMatch({ bots, seed: 42 })).toEqual(match);
});

it('distinguishes thrown, missing and explicit stop decisions at the turn cap', () => {
  const { fn } = compileCustomBot('return null;', 'stop');
  const field = [
    {
      name: 'crasher',
      fn: () => {
        throw new Error('crash');
      },
    },
    { name: 'empty', fn: () => {} },
    { name: 'stop', fn },
  ];
  const result = runMatch({ bots: field, seed: 4, maxTurns: 6 });
  expect(result).toMatchObject({ winner: null, winnerName: null, turnCount: 6 });
  expect(result.botStats.map(b => b.errors)).toEqual([2, 0, 0]);
  expect(result.botStats.every(b => b.turns === 2 && !b.invalidMoves)).toBe(true);
  expect(result.placements).toEqual(
    [...result.finalState.players]
      .sort((a, b) => b.territoryCount - a.territoryCount || b.diceCount - a.diceCount)
      .map(p => p.id)
  );
});

it('stops at three consecutive invalid moves and resets the counter after an attack', () => {
  const invalid = { from: 999, to: 1 };
  const fn = vi
    .fn()
    .mockReturnValueOnce(false)
    .mockReturnValueOnce({ from: '1', to: 2 })
    .mockImplementationOnce(bots[0].fn)
    .mockReturnValue(invalid);
  const field = [
    { name: 'a', fn },
    { name: 'b', fn },
  ];
  const match = runMatch({ bots: field, seed: 42, maxTurns: 1, recordTrajectory: true });
  expect(fn).toHaveBeenCalledTimes(6);
  const acting = match.botStats.find(s => s.turns === 1);
  expect(acting).toMatchObject({ invalidMoves: 5, attacksMade: 1, errors: 0 });
  expect(match.trajectory.actions.map(a => a.type)).toEqual(['ATTACK', 'END_TURN']);
});

it('reads a submitted move once and records only the IDs checked by the engine', () => {
  let submitted;
  const fn = vi
    .fn()
    .mockImplementationOnce(state => {
      submitted = bots[0].fn(state);
      let reads = 0;
      return {
        get from() {
          return submitted.from + reads++;
        },
        to: submitted.to,
        extra: true,
      };
    })
    .mockReturnValue({
      get from() {
        throw new Error('bad accessor');
      },
    });
  const match = runMatch({
    bots: [
      { name: 'a', fn },
      { name: 'b', fn },
    ],
    seed: 42,
    maxTurns: 1,
    recordTrajectory: true,
  });
  expect(match.trajectory.actions[0]).toEqual({ type: 'ATTACK', ...submitted });
  expect(match.botStats.find(s => s.turns)).toMatchObject({
    attacksMade: 1,
    errors: 1,
    invalidMoves: 0,
  });
});

it('rejects a duplicate name or a competitive handicap', () => {
  expect(() => runMatch({ bots: [bots[0], bots[0]] })).toThrow(/unique/i);
  expect(() => runMatch({ bots, handicap: { playerId: 0, level: 2 } })).toThrow(/handicap/);
});
