// Time the same legal decisions for every built-in bot using the arena
// adapter, without map generation, assertions or coverage in the timed loop.
import assert from 'node:assert/strict';
import { createGame, isValidAttack } from '../src/engine/index.js';
import { MAP_SIZE_PRESETS } from '../src/utils/config.js';
import { createBotState } from '../src/arena/botState.js';
import { BUILT_IN_BOTS } from '../src/arena/builtInBots.js';

const boards = Object.values(MAP_SIZE_PRESETS).flatMap(size =>
  Array.from({ length: 8 }, (_, i) => createGame({ ...size, seed: i + 1, playerCount: 2 + i }))
);

for (const { name, fn } of BUILT_IN_BOTS) {
  const decide = () => boards.map(board => fn(createBotState(board, board.turnOrder[0])));
  const expected = decide();
  assert(expected.some(Boolean), `${name} never attacks`);
  expected.forEach((move, i) => {
    if (move) assert(isValidAttack(boards[i], move.from, move.to), `${name} made an illegal move`);
  });
  const samples = [];
  for (let i = 0; i < 9; i++) {
    const start = performance.now();
    const moves = decide();
    samples.push((1000 * (performance.now() - start)) / boards.length);
    assert.deepEqual(moves, expected, `${name} changed its decisions`);
  }
  samples.sort((a, b) => a - b);
  console.log(`${name} median ${samples[4].toFixed(2)} µs/decision`);
}
