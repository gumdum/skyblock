// The monument's coral reef (Gumdum, 2026-12-06: "coral reef in the underwater temple"). The void
// has no warm ocean, so the lagoon round the monument is where coral, kelp, sea pickles, tropical
// fish, pufferfish, and dolphins live, and turtles nest on its beach. Coral grows in clumps on the
// sea floor (all five kinds in every copy), each clump of coral blocks topped with coral, fans, and
// sea pickles; seagrass and kelp cover the rest of the open floor. Nothing grows on the monument,
// in front of its entrance, or in the swim from the beach to the entrance.
import { block, mob, offset } from './blueprint-kit.js';

export const CORALS = Object.freeze(['tube', 'brain', 'bubble', 'fire', 'horn']);
export const coralBlock = kind => `minecraft:${kind}_coral_block`;
export const coralPlant = kind => `minecraft:${kind}_coral`;
export const coralFan = kind => `minecraft:${kind}_coral_fan`;
export const SEA_PICKLE = 'minecraft:sea_pickle';
export const SEAGRASS = 'minecraft:seagrass';
export const KELP = 'minecraft:kelp';
export const TROPICAL_FISH = 'minecraft:tropicalfish';
export const PUFFERFISH = 'minecraft:pufferfish';
export const DOLPHIN = 'minecraft:dolphin';
export const TURTLE = 'minecraft:turtle';

// Every block the reef places, live coral only.
export const REEF_BLOCKS = Object.freeze([
  ...CORALS.flatMap(kind => [coralBlock(kind), coralPlant(kind), coralFan(kind)]), SEA_PICKLE, SEAGRASS, KELP,
]);

// Where nothing grows, in the monument's own coordinates (see monument.js): the monument and a
// block round it, and the swim from the beach to the entrance.
export const KEEP_CLEAR = Object.freeze([
  Object.freeze({ west: -25, east: 25, north: -21, south: 13 }),
  Object.freeze({ west: -7, east: 7, north: 13, south: 40 }),
]);
export const CLUMPS = Object.freeze({ min: 9, max: 12, radius: 2, spacing: 7 });
export const KELP_HEIGHT = Object.freeze({ min: 4, max: 12 });
export const FISH = Object.freeze({ tropical: 10, puffer: 2, dolphins: 2, turtles: 2 });
// Open water over the reef where the reef's fish turn up again (see expedition-mobs.js).
export const REEF_SWIM_SPOTS = Object.freeze([
  [-30, -12, -28], [-14, -12, -29], [0, -12, -29], [14, -12, -29], [30, -12, -28],
  [-30, -12, 0], [30, -12, 0], [-20, -12, 21], [20, -12, 21],
].map(cell => Object.freeze(cell)));

const clear = (dx, dz) => !KEEP_CLEAR.some(box => dx >= box.west && dx <= box.east && dz >= box.north && dz <= box.south);

// Steps for the reef, placed after the lagoon is full of water. sea: the lagoon (monument.js SEA);
// at(dx, dy, dz): a position relative to the monument's centre at ground level.
export function reefSteps({ sea, at, random, beach }) {
  const steps = [];
  const floor = sea.floor;
  const open = [];
  for (let dx = sea.west; dx <= sea.east; dx += 1) {
    for (let dz = sea.north; dz <= sea.south; dz += 1) {
      if (clear(dx, dz)) {
        open.push([dx, dz]);
      }
    }
  }
  const used = new Set();
  const key = (dx, dz) => `${dx},${dz}`;

  // The clumps: spaced apart, each one kind of coral (the first five cover every kind).
  const centres = [];
  const wanted = random.int(CLUMPS.min, CLUMPS.max);
  for (const [dx, dz] of random.shuffle([...open])) {
    if (centres.length >= wanted) {
      break;
    }
    const edge = Math.min(dx - sea.west, sea.east - dx, dz - sea.north, sea.south - dz);
    if (edge >= CLUMPS.radius && centres.every(([cx, cz]) => Math.hypot(cx - dx, cz - dz) >= CLUMPS.spacing)) {
      centres.push([dx, dz]);
    }
  }
  const kinds = random.shuffle([...CORALS]);
  centres.forEach(([cx, cz], index) => {
    const kind = index < kinds.length ? kinds[index] : random.pick(CORALS);
    for (let dx = cx - CLUMPS.radius; dx <= cx + CLUMPS.radius; dx += 1) {
      for (let dz = cz - CLUMPS.radius; dz <= cz + CLUMPS.radius; dz += 1) {
        const near = Math.hypot(dx - cx, dz - cz);
        if (!clear(dx, dz) || used.has(key(dx, dz)) || near > CLUMPS.radius + 0.5 || (near > 1 && !random.chance(0.75))) {
          continue;
        }
        used.add(key(dx, dz));
        // Coral blocks in place of the sand, a second block on some, then coral, a fan, or pickles.
        steps.push(block(at(dx, floor, dz), coralBlock(kind)));
        let top = floor;
        if (near <= 1 || random.chance(0.25)) {
          top += 1;
          steps.push(block(at(dx, top, dz), coralBlock(random.chance(0.8) ? kind : random.pick(CORALS))));
        }
        const roll = random.next();
        const growing = random.chance(0.75) ? kind : random.pick(CORALS);
        if (roll < 0.3) {
          steps.push(waterlogged(block(at(dx, top + 1, dz), coralPlant(growing))));
        } else if (roll < 0.55) {
          steps.push(waterlogged(block(at(dx, top + 1, dz), coralFan(growing), { coral_fan_direction: random.int(0, 1) })));
        } else if (roll < 0.68) {
          steps.push(waterlogged(block(at(dx, top + 1, dz), SEA_PICKLE, { cluster_count: random.int(0, 3), dead_bit: false })));
        }
      }
    }
  });

  // Seagrass and kelp over the rest of the open floor.
  for (const [dx, dz] of open) {
    if (used.has(key(dx, dz))) {
      continue;
    }
    if (random.chance(0.03)) {
      const height = random.int(KELP_HEIGHT.min, KELP_HEIGHT.max);
      for (let dy = floor + 1; dy <= Math.min(floor + height, sea.top - 2); dy += 1) {
        steps.push(block(at(dx, dy, dz), KELP, { kelp_age: random.int(16, 24) }));
      }
    } else if (random.chance(0.14)) {
      steps.push(block(at(dx, floor + 1, dz), SEAGRASS, { sea_grass_type: 'default' }));
    }
  }

  // The reef's own animals: tropical fish and pufferfish over the clumps, two dolphins in the
  // open water, and two turtles on the beach to nest there.
  const swim = (dx, dz) => at(dx + 0.5, floor + 3, dz + 0.5);
  const over = random.shuffle([...centres]);
  for (let i = 0; i < FISH.tropical; i += 1) {
    const [dx, dz] = over[i % over.length];
    steps.push(mob(swim(dx, dz), TROPICAL_FISH));
  }
  for (let i = 0; i < FISH.puffer; i += 1) {
    const [dx, dz] = over[(i + 3) % over.length];
    steps.push(mob(swim(dx, dz), PUFFERFISH));
  }
  steps.push(mob(at(-20.5, -6, -28.5), DOLPHIN));
  steps.push(mob(at(20.5, -6, -28.5), DOLPHIN));
  for (const side of [-1, 1]) {
    steps.push(mob(at(side * 18 + 0.5, 1, beach + 0.5), TURTLE));
  }
  return { steps, centres };
}

function waterlogged(step) {
  return { ...step, waterlogged: true };
}

export const reefSwimSpots = (base) => REEF_SWIM_SPOTS.map(([dx, dy, dz]) => Object.freeze(offset(base, dx, dy, dz)));
