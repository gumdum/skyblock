// The mineshaft: an abandoned mine cut through stone and sealed in bedrock (Gumdum, 2026-12-05). Players arrive in a
// dirt-floored hub room with the exit arch at its south end; tunnels run north, east, and west from
// it, then turn and branch, differently in every copy (seeded). The tunnels are three wide and three
// tall, with oak supports every four blocks, patchy rails, cobwebs, the odd torch, chest minecarts of
// mineshaft loot, and one cave spider spawner wrapped in cobwebs. Ore shows in the tunnel walls.
// Floor, walls, and ceilings are one block of stone, locked like the ground, with bedrock behind
// (Gumdum, 2026-12-06: stone looks like a mine, bedrock and dirt did not): the wood, rails, webs,
// ore, and loot are what there is to take. No monsters turned up on their own in the buried
// tunnels (Gumdum, 2026-12-06), so the mine's come from the far ends of its tunnels (see
// expedition-mobs.js).
import { createRandom, deriveSeed } from '../../shared/value-objects/seeded-random.js';
import { BEDROCK, block, exitSteps, fill, offset, solidBox, structure } from './blueprint-kit.js';
import { spawnerStructure } from './dungeon.js';

export const FLOOR_Y = -24; // relative to the instance centre (y 64): the floor is at y 40
export const STONE = 'minecraft:stone';
export const MASS_HALF = 40; // the rock: 80 x 80 blocks round the centre
export const MASS_HEIGHT = 7; // from the floor up, so bedrock covers even the hub's stone ceiling; one layer of bedrock under the floor
export const NEST_REACH = 3; // cobwebs round the spawner, along its tunnel
export const SPAWNER_REACH = 4; // the spawner's SpawnRange (expedition_structures.py)
export const MONSTER_CLEARANCE = 12; // no monster appears closer to the arrival than this
export const REACH = 34; // no tunnel's middle line goes further from the centre than this
export const TUNNEL_HEIGHT = 3;
export const HUB = Object.freeze({ half: 5, height: 5 }); // inside: 11 x 11, five blocks tall
export const MAX_SEGMENTS = 16;
export const MAX_DEPTH = 3;
export const SUPPORT_EVERY = 4;
export const CART_TABLE = 'chests/abandoned_mineshaft';
export const MINESHAFT_SPAWNER = 'cave_spider';
export const ORE_TRIES = 72;
// Weighted like a mine, not like a jackpot: diamonds turn up, but rarely.
export const ORES = Object.freeze([
  ...Array(9).fill('minecraft:coal_ore'),
  ...Array(7).fill('minecraft:iron_ore'),
  ...Array(5).fill('minecraft:copper_ore'),
  ...Array(2).fill('minecraft:gold_ore'),
  ...Array(2).fill('minecraft:redstone_ore'),
  ...Array(2).fill('minecraft:lapis_ore'),
  'minecraft:diamond_ore',
]);
const FENCE = 'minecraft:oak_fence';
const PLANKS = 'minecraft:oak_planks';
const WEB = 'minecraft:web';
const AIR = 'minecraft:air';

// A tunnel's directions, and the names Bedrock gives them.
const DIRECTIONS = Object.freeze([
  Object.freeze({ x: 0, z: -1, name: 'north' }), Object.freeze({ x: 1, z: 0, name: 'east' }),
  Object.freeze({ x: 0, z: 1, name: 'south' }), Object.freeze({ x: -1, z: 0, name: 'west' }),
]);
const facingOf = (x, z) => DIRECTIONS.find(dir => dir.x === x && dir.z === z).name;
const left = dir => DIRECTIONS.find(other => other.x === dir.z && other.z === -dir.x);
const right = dir => DIRECTIONS.find(other => other.x === -dir.z && other.z === dir.x);

// The tunnels as straight segments, relative to the centre: each starts at `start` (its middle
// line's first cell) and runs `length` cells along `dir`. Deterministic for a seed.
export function tunnels(seed) {
  const random = createRandom(deriveSeed(seed, 'mineshaft-tunnels'));
  const segments = [];
  const queue = [
    { start: { x: 0, z: -(HUB.half + 1) }, dir: DIRECTIONS[0], depth: 0 },
    { start: { x: HUB.half + 1, z: 0 }, dir: DIRECTIONS[1], depth: 0 },
    { start: { x: -(HUB.half + 1), z: 0 }, dir: DIRECTIONS[3], depth: 0 },
  ];
  while (queue.length && segments.length < MAX_SEGMENTS) {
    const { start, dir, depth } = queue.shift();
    let length = random.int(8, 18);
    while (length >= 5 && !withinReach(along(start, dir, length - 1))) {
      length -= 1;
    }
    if (length < 5) {
      continue;
    }
    segments.push(Object.freeze({ start: Object.freeze({ ...start }), dir, length, depth }));
    if (depth >= MAX_DEPTH) {
      continue;
    }
    const end = along(start, dir, length - 1);
    const roll = random.int(0, 9);
    const next = depth + 1;
    const branch = side => queue.push({ start: { x: end.x + side.x * 2, z: end.z + side.z * 2 }, dir: side, depth: next });
    if (roll <= 2) {
      branch(random.chance(0.5) ? left(dir) : right(dir)); // a turn
    } else if (roll <= 5) {
      branch(left(dir)); // a T
      branch(right(dir));
    } else if (roll <= 7) {
      branch(left(dir)); // a crossing
      branch(right(dir));
      queue.push({ start: along(end, dir, 1), dir, depth: next });
    } else if (roll === 8) {
      queue.push({ start: along(end, dir, 1), dir, depth: next }); // straight on
    } // 9: a dead end
  }
  return Object.freeze(segments);
}

function along(cell, dir, steps) {
  return { x: cell.x + dir.x * steps, z: cell.z + dir.z * steps };
}

function withinReach(cell) {
  return Math.abs(cell.x) <= REACH && Math.abs(cell.z) <= REACH;
}

// A segment's air, relative to the centre, in x and z.
export function segmentBox(segment) {
  const end = along(segment.start, segment.dir, segment.length - 1);
  const side = { x: Math.abs(segment.dir.z), z: Math.abs(segment.dir.x) };
  return Object.freeze({
    min: Object.freeze({ x: Math.min(segment.start.x, end.x) - side.x, z: Math.min(segment.start.z, end.z) - side.z }),
    max: Object.freeze({ x: Math.max(segment.start.x, end.x) + side.x, z: Math.max(segment.start.z, end.z) + side.z }),
  });
}

const inBox = (cell, box) => cell.x >= box.min.x && cell.x <= box.max.x && cell.z >= box.min.z && cell.z <= box.max.z;
// The hub and its walls: tunnels may cut into it, but nothing is placed there but the hub itself.
const HUB_BOX = Object.freeze({ min: Object.freeze({ x: -(HUB.half + 1), z: -(HUB.half + 1) }), max: Object.freeze({ x: HUB.half + 1, z: HUB.half + 1 }) });

const middleOf = segment => along(segment.start, segment.dir, Math.floor(segment.length / 2));

// A seed's tunnels, their air, and where the cave spider spawner goes: in the middle of the longest
// tunnel that is not a crossing or the hub there.
function plan(seed) {
  const segments = tunnels(seed);
  const boxes = segments.map(segmentBox);
  // Whether a cell (relative x and z) lies in the air of a tunnel other than `own`, or in the hub.
  const elsewhere = (cell, own) => inBox(cell, HUB_BOX) || boxes.some((box, index) => index !== own && inBox(cell, box));
  const byLength = segments.map((segment, index) => index).sort((a, b) => segments[b].length - segments[a].length || a - b);
  const nest = byLength.find(index => !elsewhere(middleOf(segments[index]), index)) ?? byLength[0];
  return { segments, boxes, elsewhere, nest, nestAt: middleOf(segments[nest]) };
}

// Where the mine's monsters appear: the far end of every tunnel, well away from the arrival and the
// spawner's nest, on the floor (relative x and z).
export function monsterSpots(seed) {
  const { segments, nestAt } = plan(seed);
  const spots = [];
  for (const segment of segments) {
    const end = along(segment.start, segment.dir, segment.length - 1);
    const key = `${end.x},${end.z}`;
    if (Math.abs(end.x) + Math.abs(end.z) >= MONSTER_CLEARANCE
      && Math.abs(end.x - nestAt.x) + Math.abs(end.z - nestAt.z) > NEST_REACH + 1
      && !spots.some(spot => `${spot.x},${spot.z}` === key)) {
      spots.push(Object.freeze(end));
    }
  }
  return Object.freeze(spots);
}

export const mineshaft = Object.freeze({
  layout(centre, seed) {
    const floor = centre.y + FLOOR_Y;
    return Object.freeze({
      arrival: Object.freeze({ x: centre.x + 0.5, y: floor + 1, z: centre.z + 1.5, yaw: 180 }),
      exitPad: Object.freeze([-1, 0, 1].map(dx => Object.freeze({ x: centre.x + dx, y: floor, z: centre.z + HUB.half - 1 }))),
      anchors: Object.freeze(monsterSpots(seed).map(spot => Object.freeze(offset(centre, spot.x, FLOOR_Y + 1, spot.z)))),
    });
  },
  steps(centre, expedition, seed) {
    const random = createRandom(deriveSeed(seed, 'mineshaft'));
    const layout = this.layout(centre, seed);
    const f = FLOOR_Y;
    const at = (cell, dy) => offset(centre, cell.x, f + dy, cell.z);
    const { segments, boxes, elsewhere, nest, nestAt } = plan(seed);
    const isAir = cell => (Math.abs(cell.x) <= HUB.half && Math.abs(cell.z) <= HUB.half) || boxes.some(box => inBox(cell, box));
    const steps = [];
    // The rock, and one layer of stone to stand on, with a rim of bedrock round it.
    steps.push(...solidBox(offset(centre, -MASS_HALF, f - 1, -MASS_HALF), offset(centre, MASS_HALF - 1, f + MASS_HEIGHT, MASS_HALF - 1), BEDROCK));
    steps.push(...solidBox(offset(centre, -MASS_HALF + 1, f, -MASS_HALF + 1), offset(centre, MASS_HALF - 2, f, MASS_HALF - 2), STONE));
    // A skin of stone one block thick round every tunnel and the hub; the air cuts through it
    // where tunnels meet, so only the stone that faces the air is left.
    for (const box of boxes) {
      steps.push(fill(at({ x: box.min.x - 1, z: box.min.z - 1 }, 1), at({ x: box.max.x + 1, z: box.max.z + 1 }, TUNNEL_HEIGHT + 1), STONE));
    }
    steps.push(fill(offset(centre, -HUB.half - 1, f + 1, -HUB.half - 1), offset(centre, HUB.half + 1, f + HUB.height + 1, HUB.half + 1), STONE));
    // The tunnels, then the hub.
    for (const box of boxes) {
      steps.push(fill(at(box.min, 1), at(box.max, TUNNEL_HEIGHT), AIR));
    }
    steps.push(fill(offset(centre, -HUB.half, f + 1, -HUB.half), offset(centre, HUB.half, f + HUB.height, HUB.half), AIR));
    for (const [x, z] of [[-HUB.half, -HUB.half], [HUB.half, -HUB.half], [-HUB.half, 2], [HUB.half, 2]]) {
      steps.push(block(offset(centre, x, f + 1, z), 'minecraft:lantern'));
    }
    // The cave spider spawner's tunnel is left to its nest of cobwebs (below).
    const nearNest = (cell, index) => index === nest && Math.abs(cell.x - nestAt.x) + Math.abs(cell.z - nestAt.z) <= NEST_REACH + 1;
    // Where the spawner may put a cave spider, so no cobweb blocks it at floor level.
    const inSpawnerReach = cell => Math.abs(cell.x - nestAt.x) <= SPAWNER_REACH && Math.abs(cell.z - nestAt.z) <= SPAWNER_REACH;
    segments.forEach((segment, index) => {
      const across = { x: Math.abs(segment.dir.z), z: Math.abs(segment.dir.x) };
      const hasRails = random.chance(0.7);
      const cartAt = random.chance(0.3) ? random.int(2, segment.length - 3) : -1;
      for (let i = 0; i < segment.length; i += 1) {
        const middle = along(segment.start, segment.dir, i);
        const sides = [-1, 1].map(side => ({ x: middle.x + across.x * side, z: middle.z + across.z * side, side }));
        const cells = [middle, ...sides];
        if (cells.some(cell => elsewhere(cell, index)) || nearNest(middle, index)) {
          continue; // crossings, the hub, and the spawner's nest stay clear
        }
        if (i % SUPPORT_EVERY === 2 && i < segment.length - 1) {
          for (const side of sides) {
            steps.push(fill(at(side, 1), at(side, 2), FENCE));
          }
          steps.push(fill(at(sides[0], 3), at(sides[1], 3), PLANKS));
        } else {
          for (const side of sides) {
            if (random.chance(0.12)) {
              const dy = random.chance(0.6) ? 3 : 1;
              if (dy === 3 || !inSpawnerReach(side)) {
                steps.push(block(at(side, dy), WEB));
              }
            }
          }
          // A torch now and then, only with rock behind it (two tunnels can run side by side).
          // Bedrock's torch_facing_direction names the side its wall is on: a torch on a wall to
          // its west is 'west' (measured on BDS 1.26.66.1, 2026-12-05).
          const side = random.chance(0.05) ? random.pick(sides) : null;
          if (side && !isAir({ x: side.x + across.x * side.side, z: side.z + across.z * side.side })) {
            steps.push(block(at(side, 2), 'minecraft:torch', { torch_facing_direction: facingOf(across.x * side.side, across.z * side.side) }));
          }
        }
        if (i === cartAt || (hasRails && random.chance(0.85))) {
          steps.push(block(at(middle, 1), 'minecraft:rail', { rail_direction: segment.dir.x === 0 ? 0 : 1 }));
        }
        if (i === cartAt) {
          steps.push({ op: 'cart', at: at(middle, 1), table: CART_TABLE });
        }
      }
    });
    // The nest: cobwebs over the spawner's tunnel, but none at floor level, where a spawner puts
    // its cave spiders (a nest webbed to the floor left them nowhere to appear, Gumdum, 2026-12-06).
    const nestSegment = segments[nest];
    const nestAcross = { x: Math.abs(nestSegment.dir.z), z: Math.abs(nestSegment.dir.x) };
    for (let di = -NEST_REACH; di <= NEST_REACH; di += 1) {
      for (const side of [-1, 0, 1]) {
        const cell = along({ x: nestAt.x + nestAcross.x * side, z: nestAt.z + nestAcross.z * side }, nestSegment.dir, di);
        if (elsewhere(cell, nest)) {
          continue;
        }
        for (let dy = 2; dy <= TUNNEL_HEIGHT; dy += 1) {
          if (random.chance(0.55)) {
            steps.push(block(at(cell, dy), WEB));
          }
        }
      }
    }
    steps.push(structure(at(nestAt, 1), spawnerStructure(MINESHAFT_SPAWNER)));
    // Ore in the walls and ceilings: only where the rock faces a tunnel.
    const ores = new Set();
    for (let attempt = 0; attempt < ORE_TRIES; attempt += 1) {
      const segment = random.pick(segments);
      const across = { x: Math.abs(segment.dir.z), z: Math.abs(segment.dir.x) };
      const middle = along(segment.start, segment.dir, random.int(0, segment.length - 1));
      const ceiling = random.chance(0.2);
      const side = random.chance(0.5) ? -1 : 1;
      const cell = ceiling
        ? { x: middle.x + across.x * random.int(-1, 1), z: middle.z + across.z * random.int(-1, 1) }
        : { x: middle.x + across.x * side * 2, z: middle.z + across.z * side * 2 };
      const dy = ceiling ? TUNNEL_HEIGHT + 1 : random.int(1, TUNNEL_HEIGHT);
      const key = `${cell.x},${dy},${cell.z}`;
      if (inBox(cell, HUB_BOX) || ores.has(key) || (!ceiling && isAir(cell))) {
        continue;
      }
      ores.add(key);
      steps.push(block(at(cell, dy), random.pick(ORES)));
    }
    steps.push(...exitSteps(layout));
    return steps;
  },
});

// Every block the mineshaft is made of sits inside this box (for tests and checks).
export function mineshaftBounds(centre) {
  return Object.freeze({
    min: offset(centre, -MASS_HALF, FLOOR_Y - 1, -MASS_HALF),
    max: offset(centre, MASS_HALF - 1, FLOOR_Y + MASS_HEIGHT, MASS_HALF - 1),
  });
}
