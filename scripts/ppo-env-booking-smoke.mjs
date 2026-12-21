// Seed 35 eliminates the learner before its first decision. Credit the game
// to the league even though there is no episode for the learner to train on.
import assert from 'node:assert/strict';
import { runServer, smoke } from './lib/ppo-smoke.mjs';

await smoke('BOOKING SMOKE', async () => {
  let done;
  await runServer({
    players: 7,
    episodes: 1,
    args: ['--seed-base=35'],
    opponents: 'ai_lookahead,ai_strategist,ai_expectimax,ai_bc,ai_defensive',
    onLine(line) {
      if (line.startsWith('PPO_ENV_SERVER DONE ')) {
        done = Object.fromEntries(
          line
            .split(' ')
            .slice(2)
            .map(field => field.split('='))
        );
      }
    },
    onFrame() {
      throw new Error('seed 35 should surface no wire frames');
    },
  });
  assert(done, 'never saw a PPO_ENV_SERVER DONE line');
  assert.equal(done.decisiveGames, '1', 'zero-decision episode was not booked');
  assert(Number(done.bookSize) > 0, 'win-rate book was not credited');
  assert.equal(done.episodes, '0', 'seed 35 changed, check JS and Python parity fixtures');
  return (
    'zero-decision episode booked (decisiveGames=1) but surfaced no wire ' +
    'terminal (episodes=0) — the B2 reordering holds.'
  );
});
