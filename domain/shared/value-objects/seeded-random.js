// Deterministic pseudo-random numbers so the same seed always rebuilds the same islands.

const UINT32 = 0x100000000;

// FNV-1a 32-bit hash of any string; stable across runtimes.
export function hashString(text) {
  let hash = 0x811c9dc5;
  const value = String(text);
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

// Combines several parts into one 32-bit seed.
export function deriveSeed(...parts) {
  return hashString(parts.map(part => String(part)).join('|'));
}

// Mulberry32 generator with small helpers. next() returns a float in [0, 1).
export function createRandom(seed) {
  let state = (Number(seed) >>> 0) || 0x9e3779b9;

  function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / UINT32;
  }

  function int(min, max) {
    const low = Math.ceil(Math.min(min, max));
    const high = Math.floor(Math.max(min, max));
    return low + Math.floor(next() * (high - low + 1));
  }

  function range(min, max) {
    return min + next() * (max - min);
  }

  function chance(probability) {
    return next() < probability;
  }

  function pick(items) {
    if (!items.length) {
      return undefined;
    }
    return items[Math.floor(next() * items.length)];
  }

  function weighted(entries) {
    const total = entries.reduce((sum, entry) => sum + Math.max(0, entry.weight ?? 1), 0);
    let roll = next() * total;
    for (const entry of entries) {
      roll -= Math.max(0, entry.weight ?? 1);
      if (roll < 0) {
        return entry;
      }
    }
    return entries[entries.length - 1];
  }

  function shuffle(items) {
    const copy = [...items];
    for (let index = copy.length - 1; index > 0; index -= 1) {
      const swap = Math.floor(next() * (index + 1));
      [copy[index], copy[swap]] = [copy[swap], copy[index]];
    }
    return copy;
  }

  function fork(label) {
    return createRandom(deriveSeed(state, label));
  }

  return Object.freeze({ next, int, range, chance, pick, weighted, shuffle, fork });
}
