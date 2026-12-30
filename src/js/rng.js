/*
 * Reefborn — deterministic pseudo-random numbers.
 *
 * The seed is hashed to a 32-bit state, then gameplay consumes numbers with
 * mulberry32. The state lives inside the game object, so a game can be replayed
 * from its seed + input stream alone. Visual effects use their own randomness
 * and never touch engine state.
 */
(function () {
  const R = (globalThis.Reefborn = globalThis.Reefborn || {});

  /** Hash a string/number seed to a uint32 (xmur3-style finalizer). */
  function hashSeed(seed) {
    const str = String(seed);
    let h = 1779033703 ^ str.length;
    for (let i = 0; i < str.length; i++) {
      h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
      h = (h << 13) | (h >>> 19);
    }
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return (h ^ (h >>> 16)) >>> 0;
  }

  /** One mulberry32 step: returns { state, value } with value in [0, 1). */
  function next(state) {
    const t = (state + 0x6d2b79f5) >>> 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return { state: t, value: ((r ^ (r >>> 14)) >>> 0) / 4294967296 };
  }

  R.Rng = { hashSeed, next };
})();
