// The shipwreck: our own build, since Bedrock will not place shipwrecks or buried treasure from a
// script (see PHASE-2). A wooden ship lies beached on a sandy island with its hull sunk into the
// sand: a hold below deck with the supply and treasure chests, a broken mast, and a captain's cabin
// at the stern with the map chest. The map chest holds the add-on's Treasure Map, which points to a
// chest buried two blocks down somewhere on the same beach (Gumdum, 2026-12-05). The sand is one
// block deep over bedrock and locked (see expedition-ground.js), all but the two blocks over the
// treasure, so the beach is no sand mine.
import { createRandom, deriveSeed } from '../../shared/value-objects/seeded-random.js';
import { TREASURE_MAP_ITEM, TREASURE_MAP_LORE } from '../treasure-map.js';
import { BEDROCK, block, exitSteps, fill, item, loot, offset, surfaceLayout } from './blueprint-kit.js';

const GROUND = 63;
export const SAND = 'minecraft:sand';
// Bedrock under the sand: three layers, so the buried chest has bedrock beside and under it and
// cannot be reached from below.
export const BEDROCK_DEPTH = 3;
// The island's shore: this far from the middle, give or take the wobble, so no two look alike.
export const SHORE = Object.freeze({ radius: 24, wobble: 3 });
// The ship lies along z: the bow at dz -16, the stern at dz 2, the deck 3 above the sand.
export const SHIP = Object.freeze({ bow: -16, stern: 2, half: 3, deck: 3, cabinFront: -3 });
export const MAST = Object.freeze({ dz: -8, fallenFrom: 5, fallenTo: 12 });
export const LAGOON = Object.freeze({ dx: -12, dz: 5, radius: 2.5 });
export const SUPPLY_CHEST = Object.freeze({ dx: 0, dy: 1, dz: -12 });
export const TREASURE_CHEST = Object.freeze({ dx: -2, dy: 1, dz: 0 });
export const MAP_CHEST = Object.freeze({ dx: -2, dy: SHIP.deck + 1, dz: 1 });
export const HATCH = Object.freeze({ dx: 2, dz: -5 });
// The buried chest lies under this much sand, within TREASURE_REACH of the middle, and clear of the
// ship, the fallen mast, the lagoon, and the way between the arrival and the exit.
export const TREASURE_DEPTH = 2;
export const TREASURE_REACH = 17;
const WOODS = Object.freeze(['spruce', 'oak', 'dark_oak']);
// Ladders hang on the hull's east wall, facing west.
const LADDER = Object.freeze({ facing_direction: 4 });
const AIR = 'minecraft:air';

// How far the hull reaches either side of the keel at dz: narrow at the bow, full width aft.
export function hullHalf(dz) {
  if (dz < SHIP.bow || dz > SHIP.stern) {
    return null;
  }
  return Math.min(SHIP.half, dz - SHIP.bow);
}

const onWayIn = (dx, dz) => Math.abs(dx) <= 4 && dz >= SHIP.stern + 4;
const nearShip = (dx, dz, margin) => dz >= SHIP.bow - margin && dz <= SHIP.stern + margin && Math.abs(dx) <= SHIP.half + margin;
const nearMast = (dx, dz, margin) => Math.abs(dz - MAST.dz) <= margin && dx >= MAST.fallenFrom - margin && dx <= MAST.fallenTo + margin;
const nearLagoon = (dx, dz, margin) => Math.hypot(dx - LAGOON.dx, dz - LAGOON.dz) <= LAGOON.radius + margin;

// Open beach: inside `reach`, and clear of everything built on the sand.
function openBeach(reach, margin) {
  const spots = [];
  for (let dz = -reach; dz <= reach; dz += 1) {
    for (let dx = -reach; dx <= reach; dx += 1) {
      if (Math.hypot(dx, dz) <= reach && !nearShip(dx, dz, margin) && !nearMast(dx, dz, margin)
        && !nearLagoon(dx, dz, margin) && !onWayIn(dx, dz)) {
        spots.push([dx, dz]);
      }
    }
  }
  return spots;
}

// Where the buried chest lies in a copy with this seed.
export function treasureSpot(centre, seed) {
  const random = createRandom(deriveSeed(seed, 'shipwreck-treasure'));
  const [dx, dz] = random.pick(openBeach(TREASURE_REACH, 3));
  return Object.freeze({ x: centre.x + dx, y: GROUND - TREASURE_DEPTH, z: centre.z + dz });
}

// The shore's distance from the middle in the direction of (dx, dz), for a copy's own wobble.
function shoreOf(random) {
  const [a, b] = [random.range(0, Math.PI * 2), random.range(0, Math.PI * 2)];
  return (dx, dz) => {
    const angle = Math.atan2(dz, dx);
    return SHORE.radius + SHORE.wobble * (0.6 * Math.sin(3 * angle + a) + 0.4 * Math.sin(5 * angle + b));
  };
}

// The island: sand one block deep over bedrock, written a row at a time.
function island(base, shore) {
  const steps = [];
  const reach = SHORE.radius + SHORE.wobble;
  for (let dz = -reach; dz <= reach; dz += 1) {
    let start = null;
    for (let dx = -reach; dx <= reach + 1; dx += 1) {
      const inside = dx <= reach && Math.hypot(dx, dz) <= shore(dx, dz);
      if (inside && start === null) {
        start = dx;
      } else if (!inside && start !== null) {
        steps.push(fill(offset(base, start, -BEDROCK_DEPTH, dz), offset(base, dx - 1, -1, dz), BEDROCK));
        steps.push(fill(offset(base, start, 0, dz), offset(base, dx - 1, 0, dz), SAND));
        start = null;
      }
    }
  }
  for (let dz = -3; dz <= 3; dz += 1) {
    for (let dx = -3; dx <= 3; dx += 1) {
      if (Math.hypot(dx, dz) <= LAGOON.radius) {
        steps.push(block(offset(base, LAGOON.dx + dx, 0, LAGOON.dz + dz), 'minecraft:water'));
      }
    }
  }
  return steps;
}

function ship(base, random, wood) {
  const planks = `minecraft:${wood}_planks`;
  const log = `minecraft:${wood}_log`;
  const fence = `minecraft:${wood}_fence`;
  const at = (dx, dy, dz) => offset(base, dx, dy, dz);
  const steps = [];
  // The hull: a plank bottom sunk into the sand, two blocks of wall, and the deck.
  for (let dz = SHIP.bow; dz <= SHIP.stern; dz += 1) {
    const w = hullHalf(dz);
    steps.push(fill(at(-w, 0, dz), at(w, 0, dz), planks));
    if (w <= 1 || dz === SHIP.stern) {
      steps.push(fill(at(-w, 1, dz), at(w, 2, dz), planks));
    } else {
      steps.push(fill(at(-w, 1, dz), at(-w, 2, dz), planks), fill(at(w, 1, dz), at(w, 2, dz), planks));
    }
    steps.push(fill(at(-w, SHIP.deck, dz), at(w, SHIP.deck, dz), planks));
  }
  // Wear and tear: holes in the deck and the hull's sides, never by the hatch or under the cabin.
  for (let dz = SHIP.bow + 3; dz < SHIP.cabinFront; dz += 1) {
    const w = hullHalf(dz);
    for (let dx = -w; dx <= w; dx += 1) {
      const byHatch = Math.abs(dz - HATCH.dz) <= 1 && dx >= HATCH.dx - 1;
      if (!byHatch && dx !== 0 && random.chance(0.12)) {
        steps.push(block(at(dx, SHIP.deck, dz), AIR));
      }
    }
    for (const side of [-w, w]) {
      if (Math.abs(dz - HATCH.dz) > 1 && random.chance(0.12)) {
        steps.push(block(at(side, random.int(1, 2), dz), AIR));
      }
    }
    // Broken rails along the deck's edge.
    for (const side of [-w, w]) {
      if (random.chance(0.7)) {
        steps.push(block(at(side, SHIP.deck + 1, dz), fence));
      }
    }
  }
  // The hatch into the hold, with a ladder on the hull's wall to climb out.
  steps.push(block(at(HATCH.dx, SHIP.deck, HATCH.dz), AIR));
  for (let dy = 1; dy <= SHIP.deck; dy += 1) {
    steps.push(block(at(HATCH.dx, dy, HATCH.dz), 'minecraft:ladder', LADDER));
  }
  // The mast: a stump on the deck, and the rest fallen across the sand.
  steps.push(fill(at(0, SHIP.deck + 1, MAST.dz), at(0, SHIP.deck + 3, MAST.dz), log));
  for (let dx = MAST.fallenFrom; dx <= MAST.fallenTo; dx += 1) {
    steps.push(block(at(dx, 1, MAST.dz), log, { pillar_axis: 'x' }));
  }
  // The captain's cabin at the stern: a door on the deck, a window each side, a flat roof.
  const [front, back, top] = [SHIP.cabinFront, SHIP.stern, SHIP.deck + 3];
  steps.push(fill(at(-SHIP.half, SHIP.deck + 1, front), at(SHIP.half, top, front), planks));
  steps.push(fill(at(-SHIP.half, SHIP.deck + 1, back), at(SHIP.half, top, back), planks));
  steps.push(fill(at(-SHIP.half, SHIP.deck + 1, front + 1), at(-SHIP.half, top, back - 1), planks));
  steps.push(fill(at(SHIP.half, SHIP.deck + 1, front + 1), at(SHIP.half, top, back - 1), planks));
  steps.push(fill(at(0, SHIP.deck + 1, front), at(0, SHIP.deck + 2, front), AIR));
  steps.push(block(at(-SHIP.half, SHIP.deck + 2, front + 2), 'minecraft:glass_pane'));
  steps.push(block(at(SHIP.half, SHIP.deck + 2, front + 2), 'minecraft:glass_pane'));
  steps.push(fill(at(-SHIP.half, top + 1, front), at(SHIP.half, top + 1, back), planks));
  steps.push(block(at(2, SHIP.deck + 1, back - 1), 'minecraft:lantern'));
  // The chests: supplies in the bow, treasure aft in the hold, and the map in the cabin.
  const supply = at(SUPPLY_CHEST.dx, SUPPLY_CHEST.dy, SUPPLY_CHEST.dz);
  const treasure = at(TREASURE_CHEST.dx, TREASURE_CHEST.dy, TREASURE_CHEST.dz);
  const map = at(MAP_CHEST.dx, MAP_CHEST.dy, MAP_CHEST.dz);
  steps.push(block(supply, 'minecraft:chest'), loot(supply, 'chests/shipwreck_supply'));
  steps.push(block(treasure, 'minecraft:chest'), loot(treasure, 'chests/shipwreck_treasure'));
  // Not Bedrock's own map chest: its explorer map searches the world for buried treasure, and the
  // void has none. The add-on's own map points at this copy's buried chest instead.
  steps.push(block(map, 'minecraft:chest'));
  steps.push(item(map, TREASURE_MAP_ITEM, 1, TREASURE_MAP_LORE));
  steps.push(item(map, 'minecraft:paper', random.int(1, 4)));
  steps.push(item(map, 'minecraft:feather', random.int(1, 3)));
  return steps;
}

export const shipwreck = Object.freeze({
  layout(centre, seed = 0) {
    const treasure = treasureSpot(centre, seed);
    const digSpots = [];
    for (let dy = 1; dy <= TREASURE_DEPTH; dy += 1) {
      digSpots.push(Object.freeze({ ...treasure, y: treasure.y + dy }));
    }
    return surfaceLayout(centre, GROUND, { treasure, digSpots: Object.freeze(digSpots) });
  },
  steps(centre, expedition, seed) {
    const random = createRandom(deriveSeed(seed, 'shipwreck'));
    const layout = this.layout(centre, seed);
    const base = { ...centre, y: GROUND };
    const steps = [...island(base, shoreOf(random.fork('shore')))];
    steps.push(...ship(base, random.fork('ship'), random.pick(WOODS)));
    // The buried treasure: sand over it where the bedrock would be, the chest in the bedrock.
    const { treasure, digSpots } = layout;
    for (const spot of digSpots) {
      steps.push(block(spot, SAND));
    }
    steps.push(block(treasure, 'minecraft:chest'), loot(treasure, 'chests/buried_treasure'));
    // Dead bushes here and there on the open beach.
    const beach = openBeach(TREASURE_REACH + 1, 1).filter(([dx, dz]) => centre.x + dx !== treasure.x || centre.z + dz !== treasure.z);
    for (let index = 0; index < 6; index += 1) {
      const [dx, dz] = random.pick(beach);
      steps.push(block(offset(base, dx, 1, dz), 'minecraft:deadbush'));
    }
    steps.push(...exitSteps(layout));
    return steps;
  },
});
