// Smooth deterministic noise used to shape island outlines and surfaces.
import { createRandom, deriveSeed } from './seeded-random.js';

function smoothstep(t) {
  return t * t * (3 - 2 * t);
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

// 2D value noise in [-1, 1] on a lattice of `scale` blocks.
export function createNoise2D(seed, scale = 6) {
  const cellSize = Math.max(1, Number(scale));

  function lattice(x, z) {
    return (deriveSeed(seed, x, z) / 0xffffffff) * 2 - 1;
  }

  return function noise(x, z) {
    const fx = x / cellSize;
    const fz = z / cellSize;
    const x0 = Math.floor(fx);
    const z0 = Math.floor(fz);
    const tx = smoothstep(fx - x0);
    const tz = smoothstep(fz - z0);
    const top = lerp(lattice(x0, z0), lattice(x0 + 1, z0), tx);
    const bottom = lerp(lattice(x0, z0 + 1), lattice(x0 + 1, z0 + 1), tx);
    return lerp(top, bottom, tz);
  };
}

// Periodic noise around a circle, in roughly [-1, 1]; used for island outlines.
export function createAngularNoise(seed, harmonics = 4) {
  const random = createRandom(seed);
  const waves = [];
  let total = 0;
  for (let index = 0; index < harmonics; index += 1) {
    const amplitude = 1 / (index + 1);
    waves.push({ frequency: index + 2, phase: random.range(0, Math.PI * 2), amplitude });
    total += amplitude;
  }

  return function angularNoise(angle) {
    let sum = 0;
    for (const wave of waves) {
      sum += wave.amplitude * Math.sin(wave.frequency * angle + wave.phase);
    }
    return sum / total;
  };
}
