import { runScript } from '../helpers/script.js';

// Exercise the real server, worker and TCP protocol in the regular suite.
it.each([
  'ppo-env-smoke',
  'ppo-env-shaped-smoke',
  'ppo-env-booking-smoke',
  'ppo-env-disconnect-smoke',
])(
  '%s completes over TCP',
  script => {
    const { stdout } = runScript(script, [], 0, { timeout: 45_000 });
    expect(stdout).toContain('PASS:');
  },
  60_000
);
