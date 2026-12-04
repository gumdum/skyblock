// Places the home island and one island per biome theme scattered around it, keeping a
// guaranteed open-sky gap between every pair so each island has to be bridged to.
import { BIOME_THEMES, HOME_THEME } from './biome-themes.js';
import { maxExtent } from './island-shape.js';
import { createRandom, deriveSeed } from '../shared/value-objects/seeded-random.js';

export const MIN_EDGE_GAP = 25;
// Essentials (water, lava, iron, wood) sit close to home; everything else is scattered further out.
export const ESSENTIAL_DISTANCE = Object.freeze([55, 90]);
export const SCATTER_DISTANCE = Object.freeze([70, 190]);
export const MAX_HEIGHT_OFFSET = 6;
const LAYOUT_ATTEMPTS = 60;
const POSITION_TRIES = 300;

function edgeGap(a, b) {
  const centreDistance = Math.hypot(a.offset.dx - b.offset.dx, a.offset.dz - b.offset.dz);
  return centreDistance - maxExtent(a.radius) - maxExtent(b.radius);
}

export function minimumGap(islands) {
  let smallest = Infinity;
  for (let i = 0; i < islands.length; i += 1) {
    for (let j = i + 1; j < islands.length; j += 1) {
      smallest = Math.min(smallest, edgeGap(islands[i], islands[j]));
    }
  }
  return smallest;
}

export function isEssential(theme) {
  return theme.ring === 'inner';
}

function tryLayout(random, home, themes, shrink) {
  const placed = [home];
  for (const theme of themes) {
    const [minDistance, maxDistance] = isEssential(theme) ? ESSENTIAL_DISTANCE : SCATTER_DISTANCE;
    const radius = shrink ? theme.radius[0] : random.int(theme.radius[0], theme.radius[1]);
    let accepted = null;
    for (let attempt = 0; attempt < POSITION_TRIES && !accepted; attempt += 1) {
      const angle = random.range(0, Math.PI * 2);
      // Square-root sampling spreads islands evenly over the ring's area, not bunched inward.
      const distance = Math.sqrt(random.range(minDistance ** 2, maxDistance ** 2));
      const candidate = {
        id: theme.id,
        themeId: theme.id,
        essential: isEssential(theme),
        radius,
        offset: {
          dx: Math.round(Math.cos(angle) * distance),
          dy: random.int(-MAX_HEIGHT_OFFSET, MAX_HEIGHT_OFFSET),
          dz: Math.round(Math.sin(angle) * distance),
        },
      };
      if (placed.every(other => edgeGap(candidate, other) >= MIN_EDGE_GAP)) {
        accepted = candidate;
      }
    }
    if (!accepted) {
      return null;
    }
    placed.push(accepted);
  }
  return placed;
}

// Deterministic for a seed. Islands come back in build order: home, essentials, then the rest
// from nearest to farthest so the archipelago grows outward while a player watches.
export function layoutArchipelago(seed) {
  const random = createRandom(deriveSeed(seed, 'layout'));
  const home = {
    id: HOME_THEME.id,
    themeId: HOME_THEME.id,
    essential: true,
    radius: random.int(HOME_THEME.radius[0], HOME_THEME.radius[1]),
    offset: { dx: 0, dy: 0, dz: 0 },
  };
  // Largest islands are placed first; they are the hardest to fit.
  const ordered = [...BIOME_THEMES].sort((a, b) =>
    Number(isEssential(b)) - Number(isEssential(a)) || b.radius[1] - a.radius[1] || a.id.localeCompare(b.id));

  let islands = null;
  for (let attempt = 0; attempt < LAYOUT_ATTEMPTS && !islands; attempt += 1) {
    islands = tryLayout(random, home, ordered, attempt >= LAYOUT_ATTEMPTS / 2);
  }
  if (!islands) {
    throw new Error('Archipelago layout could not fit every island; widen SCATTER_DISTANCE.');
  }

  const [first, ...rest] = islands;
  rest.sort((a, b) => Number(b.essential) - Number(a.essential)
    || Math.hypot(a.offset.dx, a.offset.dz) - Math.hypot(b.offset.dx, b.offset.dz));
  return [first, ...rest].map(island => Object.freeze({ ...island, seed: deriveSeed(seed, 'island', island.id) }));
}
