/** Mulberry32 with serializable uint32 state. */
export function createRng(seed) {
  let s = seed >>> 0;

  function next() {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 0x100000000;
  }

  // Both endpoints are inclusive.
  function nextInt(min, max) {
    if (min > max) throw new RangeError(`nextInt: min (${min}) must be <= max (${max})`);
    return min + Math.floor(next() * (max - min + 1));
  }

  function shuffle(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = nextInt(0, i);
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  return { next, nextInt, nextFloat: next, shuffle, state: () => s >>> 0 };
}

export const mulberry32 = seed => createRng(seed).next;

// Each decision gets a fresh stream. Offset the seat so even seat zero
// differs from the battle RNG. Invalid retries repeat the same stream.
export function deriveBotRandom(rngState, playerId) {
  if (!Number.isInteger(rngState) || !Number.isInteger(playerId)) {
    throw new TypeError(
      `deriveBotRandom: rngState and playerId must be integers, got rngState=${rngState}, playerId=${playerId}`
    );
  }
  return mulberry32(rngState ^ Math.imul(playerId + 1, 0x9e3779b9));
}
