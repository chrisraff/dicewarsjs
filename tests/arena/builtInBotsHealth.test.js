import { COMPETITIVE_ROSTER } from '../../src/arena/competitiveRoster.js';
import { BUILT_IN_BOTS, PLAYER_VISIBLE_BOTS } from '../../src/arena/builtInBots.js';
import { runMatch } from '../../src/arena/matchRunner.js';

it('keeps the training order, hidden opponents and strength-ordered competition seats distinct', () => {
  const names = bots => bots.map(b => b.name);
  expect(names(BUILT_IN_BOTS)).toEqual([
    'Example',
    'Default',
    'Defensive',
    'Adaptive',
    'Strategist',
    'Lookahead',
    'Expectimax',
    'BC',
    'PPO',
    'Conqueror',
    'Blitz',
    'Survivor',
  ]);
  expect(names(BUILT_IN_BOTS.filter(b => b.hidden))).toEqual([
    'Example',
    'Defensive',
    'Expectimax',
    'BC',
    'PPO',
  ]);
  expect(names(BUILT_IN_BOTS.filter(b => b.persona))).toEqual(['Conqueror', 'Blitz', 'Survivor']);
  expect(names(PLAYER_VISIBLE_BOTS)).toEqual([
    'Conqueror',
    'Blitz',
    'Survivor',
    'Lookahead',
    'Strategist',
    'Adaptive',
    'Default',
  ]);
  expect(structuredClone(COMPETITIVE_ROSTER)).toEqual(COMPETITIVE_ROSTER);
  for (const [i, bot] of PLAYER_VISIBLE_BOTS.entries()) {
    expect(bot).toBe(BUILT_IN_BOTS.find(b => b.id === COMPETITIVE_ROSTER[i].id));
    expect(bot).toMatchObject(COMPETITIVE_ROSTER[i]);
  }
});

// A broken registration can produce a completed game with no attacks (#52).
// A passive bot may sit out one particular board, so accumulate several seeds.
it('every built-in attacks and makes only legal moves in the full field', () => {
  const attacks = new Map(BUILT_IN_BOTS.map(bot => [bot.name, 0]));
  for (let seed = 1; seed <= 6; seed++) {
    const { botStats } = runMatch({ bots: BUILT_IN_BOTS, seed, recordHistory: false });
    for (const bot of botStats) {
      expect(bot).toMatchObject({ errors: 0, invalidMoves: 0 });
      attacks.set(bot.name, attacks.get(bot.name) + bot.attacksMade);
    }
  }
  expect([...attacks].filter(([, count]) => count === 0)).toEqual([]);
}, 60_000);
