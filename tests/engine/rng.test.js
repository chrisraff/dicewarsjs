import { createRng, deriveBotRandom } from '../../src/engine/rng.js';

const draws = next => Array.from({ length: 5 }, () => next() * 2 ** 32);

it('keeps the original Mulberry32 stream across save and restore', () => {
  const rng = createRng(42);
  expect(draws(rng.next)).toEqual([2581720956, 1925393290, 3661312704, 2876485805, 750819978]);
  expect(rng.state()).toBe(567894515);
  const resumed = createRng(rng.state());
  expect(draws(resumed.nextFloat)).toEqual(draws(rng.next));
  expect(draws(createRng(-1).next)).toEqual(draws(createRng(0xffffffff).next));
  expect(draws(createRng(2 ** 32).next)).toEqual(draws(createRng(0).next));
});

it('samples inclusive integer bounds, including negative and singleton ranges', () => {
  const rng = createRng(0);
  expect(new Set(Array.from({ length: 50 }, () => rng.nextInt(-2, 1)))).toEqual(
    new Set([-2, -1, 0, 1])
  );
  expect(rng.nextInt(4, 4)).toBe(4);
  expect(() => rng.nextInt(4, 3)).toThrow(RangeError);
});

it('mixes the seat into an independent stream that repeats on invalid retries', () => {
  const draw = (state, seat) => draws(deriveBotRandom(state, seat));
  expect(draw(42, 0)[0]).toBe(2067236868);
  expect(draw(42, 1)[0]).toBe(3257649202);
  expect(draw(42, 0)).toEqual(draw(42, 0));
  expect(draw(42, 0)).not.toEqual(draw(43, 0));
  expect(draw(42, 0)).not.toEqual(draws(createRng(42).next));
  for (const value of [undefined, NaN, 1.5]) {
    expect(() => deriveBotRandom(value, 0)).toThrow(TypeError);
    expect(() => deriveBotRandom(0, value)).toThrow(TypeError);
  }
});
