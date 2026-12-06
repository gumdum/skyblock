// The jungle temple: our own build, as Bedrock will not place one from a script (Gumdum,
// 2026-12-05). A mossy cobblestone temple of three stepped tiers stands in a clearing of jungle.
// Inside the hall a stairway goes down to two secrets. Along the west corridor a tripwire is
// strung across the way: it is wired through the wall to a dispenser of arrows at the far end,
// and a chest waits in an alcove past it. In the room to the east three levers stand on the
// wall; only one of them (a different one in every copy) is wired, through a channel hidden in
// the wall, to an iron door, and the second chest is behind that door. The grass is one block deep
// over bedrock and locked (see expedition-ground.js); the temple's own blocks are there to take.
import { createRandom, deriveSeed } from '../../shared/value-objects/seeded-random.js';
import { treeBlocks } from '../../islands/tree-shapes.js';
import { block, exitSteps, fill, item, loot, offset, platform, solidBox, surfaceLayout } from './blueprint-kit.js';

export const GROUND = 63;
export const COBBLE = 'minecraft:cobblestone';
export const MOSSY = 'minecraft:mossy_cobblestone';
export const BRICKS = 'minecraft:stone_bricks';
export const MOSSY_BRICKS = 'minecraft:mossy_stone_bricks';
export const CHISELED = 'minecraft:chiseled_stone_bricks';
export const LEAVES = 'minecraft:jungle_leaves';
export const HOOK = 'minecraft:tripwire_hook';
export const WIRE = 'minecraft:trip_wire';
export const DUST = 'minecraft:redstone_wire';
export const DISPENSER = 'minecraft:dispenser';
export const LEVER = 'minecraft:lever';
export const DOOR = 'minecraft:iron_door';
export const CHEST_TABLE = 'chests/jungle_temple';
const AIR = 'minecraft:air';
// The clearing: a square of grass this far round the middle.
export const JUNGLE_HALF = 24;
// The temple's ground floor runs from -halfX to halfX and -halfZ to halfZ; its doorway is in the
// south wall (z = halfZ), facing the arrival.
export const TEMPLE = Object.freeze({ halfX: 6, halfZ: 7, hall: 4 });
// Under the hall, everything is relative to the ground: the basement floor, and the cobblestone
// block the corridors and rooms are cut from.
export const BASEMENT = Object.freeze({ floor: -5, min: Object.freeze({ x: -7, y: -6, z: -8 }), max: Object.freeze({ x: 8, y: -1, z: 6 }) });
export const BEDROCK_DEPTH = 8;

// Where everything in the basement is, relative to the centre (dx, dy, dz), so the tests can check
// that the wiring joins up.
export const STAIRS = Object.freeze([0, 1, 2, 3, 4].map(k => Object.freeze({ dx: -4, floor: -1 - k, dz: 4 - k })));
export const TRAP = Object.freeze({
  wire: Object.freeze([-4, -4, -3]),
  hooks: Object.freeze([
    Object.freeze({ at: Object.freeze([-5, -4, -3]), wall: Object.freeze([-6, -4, -3]), facing: 'east' }),
    Object.freeze({ at: Object.freeze([-3, -4, -3]), wall: Object.freeze([-2, -4, -3]), facing: 'west' }),
  ]),
  dispenser: Object.freeze([-4, -4, -7]),
  // From beside the east hook's wall block, through the rock, to the dispenser's side.
  dust: Object.freeze([[-1, -4, -3], [-1, -4, -4], [-1, -4, -5], [-1, -4, -6], [-1, -4, -7], [-2, -4, -7], [-3, -4, -7]].map(cell => Object.freeze(cell))),
  chest: Object.freeze([-5, -4, -5]),
});
export const PUZZLE = Object.freeze({
  room: Object.freeze({ min: Object.freeze([0, -4, -2]), max: Object.freeze([4, -2, 2]) }),
  // The levers stand at x 4 on the east wall (x 5), one per row.
  levers: Object.freeze([-1, 0, 1]),
  door: Object.freeze([4, -4, -3]),
  chest: Object.freeze([4, -4, -6]),
});
// The hidden channel from the wired lever's wall block to the door: one dust east of the wall
// block, a run north along x 7, then west to beside the door's upper half.
export function puzzleDust(leverDz) {
  const cells = [[6, -3, leverDz]];
  for (let dz = leverDz; dz >= -3; dz -= 1) {
    cells.push([7, -3, dz]);
  }
  cells.push([6, -3, -3], [5, -3, -3]);
  return cells;
}

// Bedrock's numbers for which way a tripwire hook and a dispenser face.
const HOOK_DIRECTION = Object.freeze({ south: 0, west: 1, north: 2, east: 3 });
const FACING_SOUTH = 3;

export const jungleTemple = Object.freeze({
  layout: centre => surfaceLayout(centre, GROUND, {}, { arrivalDz: 13, exitDz: 18 }),
  steps(centre, expedition, seed) {
    const random = createRandom(deriveSeed(seed, 'jungle-temple'));
    const base = { x: centre.x, y: GROUND, z: centre.z };
    const at = (dx, dy, dz) => offset(base, dx, dy, dz);
    const cell = ([dx, dy, dz]) => at(dx, dy, dz);
    const { halfX: hx, halfZ: hz, hall } = TEMPLE;
    const steps = [];
    // The clearing: one block of grass over bedrock deep enough to hold the basement.
    steps.push(...platform(base, { half: JUNGLE_HALF, top: GROUND, depth: BEDROCK_DEPTH }));

    // Three stepped tiers of cobblestone; the ground floor is a hall with a stone brick floor.
    steps.push(...solidBox(at(-hx, 1, -hz), at(hx, hall + 1, hz), COBBLE));
    steps.push(...solidBox(at(-hx + 2, hall + 2, -hz + 2), at(hx - 2, hall + 4, hz - 2), COBBLE));
    steps.push(...solidBox(at(-hx + 4, hall + 5, -hz + 4), at(hx - 4, hall + 6, hz - 4), COBBLE));
    steps.push(block(at(0, hall + 7, 0), CHISELED));
    steps.push(...solidBox(at(-hx + 1, 1, -hz + 1), at(hx - 1, hall, hz - 1), AIR));
    steps.push(fill(at(-hx, 0, -hz), at(hx, 0, hz), BRICKS));
    for (let dx = -hx + 1; dx <= hx - 1; dx += 1) {
      for (let dz = -hz + 1; dz <= hz - 1; dz += 1) {
        if (random.chance(0.3)) {
          steps.push(block(at(dx, 0, dz), MOSSY_BRICKS));
        }
      }
    }
    // Moss on the outside: about a third of every outer face.
    const outer = [];
    for (let dy = 1; dy <= hall + 1; dy += 1) {
      for (let dx = -hx; dx <= hx; dx += 1) {
        outer.push([dx, dy, -hz], [dx, dy, hz]);
      }
      for (let dz = -hz + 1; dz <= hz - 1; dz += 1) {
        outer.push([-hx, dy, dz], [hx, dy, dz]);
      }
    }
    for (const [dx, dy, dz] of outer) {
      if (random.chance(0.35)) {
        steps.push(block(at(dx, dy, dz), MOSSY));
      }
    }
    // Leaves grown over the ledges round the upper tiers.
    for (let dx = -hx; dx <= hx; dx += 1) {
      for (let dz = -hz; dz <= hz; dz += 1) {
        const onLedge = Math.abs(dx) > hx - 2 || Math.abs(dz) > hz - 2;
        if (onLedge && random.chance(0.25)) {
          steps.push(block(at(dx, hall + 2, dz), LEAVES, { persistent_bit: true, update_bit: false }));
        }
      }
    }
    // The doorway in the south wall, framed in chiseled stone bricks, and window slits.
    steps.push(fill(at(-2, 1, hz), at(2, 4, hz), CHISELED));
    steps.push(fill(at(-1, 1, hz), at(1, 3, hz), AIR));
    for (const d of [-3, 0, 3]) {
      steps.push(block(at(d, 3, -hz), AIR));
      steps.push(block(at(-hx, 3, d), AIR));
      steps.push(block(at(hx, 3, d), AIR));
    }
    // Pillars in the hall.
    for (const [dx, dz] of [[-3, -3], [3, -3], [-3, 3], [3, 3]]) {
      steps.push(fill(at(dx, 1, dz), at(dx, hall, dz), BRICKS));
    }

    // The basement: a block of cobblestone under the hall, with the rooms cut out of it.
    steps.push(...solidBox(cell([BASEMENT.min.x, BASEMENT.min.y, BASEMENT.min.z]), cell([BASEMENT.max.x, BASEMENT.max.y, BASEMENT.max.z]), COBBLE));
    for (const { dx, floor, dz } of STAIRS) {
      steps.push(fill(at(dx, floor + 1, dz), at(dx, floor + 3, dz), AIR));
    }
    const f = BASEMENT.floor;
    steps.push(fill(at(-4, f + 1, 0), at(-4, f + 3, -6), AIR)); // the west corridor
    steps.push(fill(at(-3, f + 1, 0), at(-1, f + 3, 0), AIR)); // the way east to the puzzle room
    steps.push(fill(at(-5, f + 1, -5), at(-5, f + 2, -5), AIR)); // the alcove past the tripwire
    steps.push(fill(cell(PUZZLE.room.min), cell(PUZZLE.room.max), AIR));
    steps.push(fill(at(4, f + 1, -4), at(4, f + 2, -4), AIR)); // behind the door
    steps.push(fill(at(3, f + 1, -6), at(5, f + 2, -5), AIR)); // the hidden chest's room

    // The arrow trap: hooks on both walls, the wire between them, the wiring to the dispenser.
    for (const hook of TRAP.hooks) {
      steps.push(block(cell(hook.at), HOOK, { direction: HOOK_DIRECTION[hook.facing], attached_bit: true, powered_bit: false }));
    }
    steps.push(block(cell(TRAP.wire), WIRE, { attached_bit: true, disarmed_bit: false, powered_bit: false, suspended_bit: false }));
    for (const dust of TRAP.dust) {
      steps.push(block(cell(dust), DUST, { redstone_signal: 0 }));
    }
    steps.push(block(cell(TRAP.dispenser), DISPENSER, { facing_direction: FACING_SOUTH, triggered_bit: false }));
    steps.push(item(cell(TRAP.dispenser), 'minecraft:arrow', random.int(5, 9)));
    steps.push(block(cell(TRAP.chest), 'minecraft:chest'));
    steps.push(loot(cell(TRAP.chest), CHEST_TABLE));

    // The lever puzzle: three levers, one wired to the iron door.
    const wired = random.pick(PUZZLE.levers);
    for (const dz of PUZZLE.levers) {
      steps.push(block(at(4, -3, dz), LEVER, { lever_direction: 'west', open_bit: false }));
    }
    for (const dust of puzzleDust(wired)) {
      steps.push(block(cell(dust), DUST, { redstone_signal: 0 }));
    }
    const [doorX, doorY, doorZ] = PUZZLE.door;
    const doorStates = { 'minecraft:cardinal_direction': 'north', door_hinge_bit: false, open_bit: false };
    steps.push(block(at(doorX, doorY, doorZ), DOOR, { ...doorStates, upper_block_bit: false }));
    steps.push(block(at(doorX, doorY + 1, doorZ), DOOR, { ...doorStates, upper_block_bit: true }));
    steps.push(block(cell(PUZZLE.chest), 'minecraft:chest'));
    steps.push(loot(cell(PUZZLE.chest), CHEST_TABLE));

    // Jungle trees round the clearing, melons and ferns on the grass, clear of the way in and out.
    for (let index = 0; index < 7; index += 1) {
      const angle = (index / 7) * Math.PI * 2 + random.range(-0.25, 0.25);
      const distance = random.range(13, 18);
      const tx = Math.round(Math.sin(angle) * distance);
      const tz = Math.round(Math.cos(angle) * distance);
      if (tz > hz && Math.abs(tx) < 5) {
        continue;
      }
      for (const part of treeBlocks('jungle', random.fork(`tree-${index}`))) {
        steps.push(block(at(tx + part.dx, part.dy, tz + part.dz), part.block));
      }
    }
    for (let index = 0; index < 16; index += 1) {
      const dx = random.int(-JUNGLE_HALF + 2, JUNGLE_HALF - 3);
      const dz = random.int(-JUNGLE_HALF + 2, JUNGLE_HALF - 3);
      const nearTemple = Math.abs(dx) <= hx + 1 && Math.abs(dz) <= hz + 1;
      const onTheWay = Math.abs(dx) <= 3 && dz > hz;
      if (!nearTemple && !onTheWay) {
        steps.push(block(at(dx, 1, dz), random.chance(0.3) ? 'minecraft:melon_block' : 'minecraft:fern'));
      }
    }
    steps.push(...exitSteps(this.layout(centre)));
    return steps;
  },
});
