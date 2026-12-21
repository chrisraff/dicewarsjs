import { ai_strategist } from '../../src/ai/ai_strategist.js';
import { createGameMock, decision } from '../mocks/gameMock.js';

const choose = fixture => decision(createGameMock(fixture), ai_strategist);

it('cuts the middle of the largest enemy group', () => {
  const move = choose({
    owners: [1, 2, 2, 2],
    dice: [4, 2, 2, 2],
    paths: [
      [2, 3, 4],
      [3, 1, 4],
    ],
  });
  expect(move).toEqual([1, 3]);
});

it('spends a reserve to chip at the leader once the field narrows', () => {
  const stalemate = owners =>
    choose({
      owners,
      dice: owners.map(() => 8),
      paths: [[5, 4, 1, 2, 3, 6], ...(owners.length > 6 ? [[3, 7]] : [])],
      stock: 16,
    });
  expect(stalemate([0, 0, 0, 1, 1, 2])).toEqual([4, 1]);
  expect(stalemate([0, 0, 0, 1, 1, 2, 3])).toBeNull();
});

it('takes a below-threshold attack on the leader only with a full stack banked', () => {
  const fallback = stock =>
    choose({
      owners: [0, 0, 0, 1, 2, ...Array(6).fill(1)],
      dice: [6, 8, 8, 6, 5, ...Array(6).fill(1)],
      paths: [
        [4, 1, 2, 3, 1],
        [3, 5],
      ],
      stock,
    });
  expect(fallback(7)).toBeNull();
  expect(fallback(8)).toEqual([4, 1]);
});

it('presses a wide field at 5/12 of the dice but waits at 5/14 (#115)', () => {
  const owners = [0, 0, 0, 1, 1, 2, 2, 3, 4, 1, 1, 1];
  const paths = [
    [4, 5, 10, 11, 12],
    [4, 1, 2, 3, 1],
    [7, 6, 3, 8],
    [9, 3],
  ];
  const frontier = () => choose({ owners, dice: owners.map(() => 8), paths, stock: 16 });
  expect(frontier()).toEqual([4, 1]);
  owners.push(2, 2);
  paths.push([6, 13, 14]);
  expect(frontier()).toBeNull();
});
