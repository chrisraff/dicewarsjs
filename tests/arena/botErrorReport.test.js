import { reportBotErrors } from '../../src/arena/botErrorReport.js';

it('counts errors per turn, isolates bots with no valid attacks and reports worst first', () => {
  const warn = vi.fn();
  const flagged = reportBotErrors(
    [
      { name: 'intermittent', errors: 5, turns: 8, attacks: 100 },
      { name: 'crash', errors: 1 },
      { name: 'invalid', turns: 2, invalidMoves: 6 },
      { name: 'legal pass', turns: 12 },
      { name: 'never acted' },
      { name: 'exact threshold', errors: 5, turns: 10, attacks: 1 },
      { name: 'missing denominator', errors: 3, attacks: 1 },
      { name: 'overactive', turns: 3, attacks: 300, invalidMoves: 10, maxMovesHit: 3 },
    ],
    { label: '[Trial]', warn }
  );
  expect(flagged.map(b => [b.name, b.errorFraction])).toEqual([
    ['crash', 1],
    ['invalid', 1],
    ['intermittent', 0.625],
  ]);
  expect(warn).toHaveBeenCalledTimes(3);
  expect(warn.mock.calls[1][0]).toMatch(/invalid.*6 invalid move/);
  expect(warn.mock.calls[2][0]).toMatch(/Trial.*intermittent.*5 of 8 turn.*62.5%/);
});

it('uses the caller’s threshold and the default warning sink', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    const flagged = reportBotErrors([{ name: 'suspect', errors: 2, turns: 10, attacks: 1 }], {
      threshold: 0.1,
    });
    expect(flagged).toMatchObject([{ name: 'suspect', errorFraction: 0.2 }]);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/Arena.*suspect/));
  } finally {
    warn.mockRestore();
  }
});
