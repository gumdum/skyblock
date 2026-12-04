// Floating-island geometry: a noisy round outline, a gently uneven top, and an underside
// that tapers to a point like an upside-down cone.
import { createAngularNoise, createNoise2D } from '../shared/value-objects/value-noise.js';
import { deriveSeed } from '../shared/value-objects/seeded-random.js';

export const OUTLINE_VARIATION = 0.18;

// Largest distance from the centre any block of an island with this radius can reach.
export function maxExtent(radius) {
  return Math.ceil(radius * (1 + OUTLINE_VARIATION)) + 1;
}

// Returns the island columns relative to its centre: { dx, dz, top, bottom, edge }, where
// top/bottom are relative y offsets (top >= 0 > bottom) and edge is 0 at the centre, 1 at the rim.
export function islandColumns({ seed, radius, depth = 0.9, flatTop = false }) {
  const outline = createAngularNoise(deriveSeed(seed, 'outline'));
  const surface = createNoise2D(deriveSeed(seed, 'surface'), 5);
  const underside = createNoise2D(deriveSeed(seed, 'underside'), 3);
  const extent = maxExtent(radius);
  const maxDepth = Math.max(3, Math.round(radius * depth));
  const columns = [];

  for (let dx = -extent; dx <= extent; dx += 1) {
    for (let dz = -extent; dz <= extent; dz += 1) {
      const distance = Math.hypot(dx, dz);
      const edgeRadius = radius * (1 + OUTLINE_VARIATION * outline(Math.atan2(dz, dx)));
      if (distance > edgeRadius) {
        continue;
      }
      const edge = Math.min(1, distance / edgeRadius);
      const top = flatTop ? 0 : Math.round(surface(dx, dz) * 1.2 - (edge > 0.85 ? 1 : 0));
      const taper = 1 - Math.pow(edge, 1.6);
      const depthHere = Math.max(1, Math.round(maxDepth * taper * (0.8 + 0.2 * underside(dx, dz))));
      columns.push({ dx, dz, top: Math.max(-1, top), bottom: Math.min(-1, -depthHere), edge });
    }
  }

  return columns;
}
