// A tiny seeded random source (mulberry32) so a maze, a screenshot scene and a replay all
// come out the same from the same seed. The game never calls Math.random for anything that
// shapes a level; cosmetic flicker may, and nothing graded depends on it.

export function makeRandom(seed) {
  let state = (seed >>> 0) || 1;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    /** A float in [low, high). */
    range: (low, high) => low + next() * (high - low),
    /** An integer in [0, bound). */
    int: (bound) => Math.floor(next() * bound),
    /** A shuffled copy of `items`. */
    shuffle(items) {
      const out = items.slice();
      for (let i = out.length - 1; i > 0; i -= 1) {
        const j = Math.floor(next() * (i + 1));
        [out[i], out[j]] = [out[j], out[i]];
      }
      return out;
    },
    pick: (items) => items[Math.floor(next() * items.length)],
  };
}

/** The seed a run starts from: ?seed= when given (screenshots, shared mazes), else the clock. */
export function seedFromLocation(search) {
  const raw = new URLSearchParams(search ?? '').get('seed');
  const parsed = raw === null ? NaN : Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed >>> 0 : (Date.now() % 2147483647) >>> 0;
}
