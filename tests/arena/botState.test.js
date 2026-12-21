import { createBotState } from '../../src/arena/botState.js';
import { createGame, applyAction, getValidMoves } from '../../src/engine/index.js';

it('exposes only immutable public board data, shared between the full and personal lists', () => {
  const game = createGame({ seed: 42, playerCount: 4 });
  const seat = game.turnOrder[0];
  const view = createBotState(game, seat);
  expect(Object.keys(view).sort()).toEqual([
    'activePlayers',
    'allAreas',
    'gamePhase',
    'myAreas',
    'myPlayer',
    'players',
    'random',
    'totalPlayers',
    'turnNumber',
    'turnsTaken',
  ]);
  expect(view).toMatchObject({
    myPlayer: seat,
    activePlayers: 4,
    totalPlayers: 4,
    gamePhase: 'early',
    turnNumber: 0,
    turnsTaken: 0,
  });
  for (const obj of [view, view.allAreas, view.myAreas, view.players, ...view.players]) {
    expect(Object.isFrozen(obj)).toBe(true);
  }
  const land = game.areas.filter(a => a.size);
  expect(view.allAreas).toEqual(
    land.map(({ id, owner, dice, neighborAreaIds }) => ({
      id,
      owner,
      dice,
      neighbors: neighborAreaIds,
      isBorder: neighborAreaIds.some(i => game.areas[i].owner !== owner),
    }))
  );
  for (const area of view.allAreas) {
    expect(Object.isFrozen(area)).toBe(true);
    expect(Object.isFrozen(area.neighbors)).toBe(true);
    expect(view.myAreas.includes(area)).toBe(area.owner === seat);
  }
  expect(view.players).toEqual(
    game.players.map(p => ({
      id: p.id,
      territories: p.territoryCount,
      totalDice: p.diceCount,
      connectedTerritories: p.largestGroup,
      reinforcements: p.stock,
      eliminated: p.eliminated,
      turnsUntilActs: game.turnOrder.indexOf(p.id),
    }))
  );
  expect(game).toEqual(createGame({ seed: 42, playerCount: 4 }));
});

it('ignores inaccessible neighbors, counts only active players and wraps the turn clock', () => {
  const game = createGame({ seed: 7, playerCount: 4 });
  const { players, areas } = game;
  const [a, b, c] = areas.filter(area => area.size);
  a.neighborAreaIds = [0, b.id, c.id, 999];
  b.size = 0;
  players[1].eliminated = true;
  const state = { ...game, turnOrder: [0, 1, 2, 3] };
  const view = createBotState(state, 3);
  expect(view.allAreas.find(area => area.id === a.id).neighbors).toEqual([c.id]);
  expect(view.allAreas.some(area => area.id === b.id)).toBe(false);
  expect(view.players.map(p => p.turnsUntilActs)).toEqual([1, 0, 2, 0]);
  expect(view.activePlayers).toBe(3);
  expect(view.gamePhase).toBe('mid');
  players[2].eliminated = true;
  expect(createBotState(state, 3).gamePhase).toBe('late');
  expect(createBotState({ ...game, turnNumber: 5, turnsTaken: 13 }, 0)).toMatchObject({
    turnNumber: 5,
    turnsTaken: 13,
  });
  expect(() => createBotState({ ...game, turnOrder: null }, 0)).toThrow(/turnOrder/);
  expect(() => createBotState(game, 99)).toThrow(/not in turnOrder/);
});

it('repeats a decision stream until the board advances', () => {
  const game = createGame({ seed: 42, playerCount: 4 });
  const seat = game.turnOrder[0];
  const roll = state => createBotState(state, seat).random();
  const before = roll(game);
  expect(roll(game)).toBe(before);
  expect(createBotState(game, game.turnOrder[1]).random()).not.toBe(before);
  const [move] = getValidMoves(game);
  expect(roll(applyAction(game, { type: 'ATTACK', ...move }))).not.toBe(before);
});
