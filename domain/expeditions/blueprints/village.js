// The village: our own build, since Bedrock will not place its villages from a script (see
// PHASE-2). A plains village laid out differently in every copy (seeded; Gumdum, 2026-12-06: "make
// it a regular random village"): a fountain in the middle with the bell beside it, dirt paths that
// leave it west, east, and north (south runs to the arrival), bending and branching, and buildings
// set along the paths facing them: a library with bookshelves, a weaponsmith's stone smithy with
// furnaces and lava, and oak houses with pitched roofs, one for each job. Fields with water trenches,
// an animal pen, and lamp posts fill the gaps. Every villager starts in their house, which holds a
// bed and their workstation; the farmers' houses have a spare bed for breeding. The jobs buy cheap
// things, so players can earn the emeralds to take villagers home (villager-trips.js). Like every
// expedition, it stands on one block of locked grass over bedrock; the fields' farmland and the
// paths are ground too (see expedition-ground.js).
import { createRandom, deriveSeed } from '../../shared/value-objects/seeded-random.js';
import { block, exitSteps, fill, loot, mob, offset, platform, surfaceLayout } from './blueprint-kit.js';

export const GROUND = 63;
const HILL = Object.freeze({ half: 32, top: GROUND });
// Everything the plan places (with its one-block margin) stays inside this square, clear of the
// fence round the edge at -32 and 31.
export const AREA = Object.freeze({ min: -30, max: 29 });
// Kept clear for the arrival, the path to it, and the exit arch.
const ARRIVAL_ZONE = Object.freeze({ x0: -3, z0: 5, x1: 3, z1: 21 });
const PLAZA_HALF = 4;
const FOUNTAIN_HALF = 2;
const ROAD_END = 27;

const PLANKS = 'minecraft:oak_planks';
const LOG = 'minecraft:oak_log';
const FLOOR = 'minecraft:cobblestone';
const PATH = 'minecraft:grass_path';
const FENCE = 'minecraft:oak_fence';
const AIR = 'minecraft:air';
export const VILLAGER_TYPE = 'minecraft:villager_v2';
// Bedrock gives a plain spawn a random job, and the "spawn_<job>" events are random too (the
// throwaway test, 2026-12-05). Unemployed villagers did not take a workstation there in ten
// minutes with no player near. So each villager spawns unemployed (Bedrock's own village event)
// and is then told its house's job with "minecraft:become_<job>", which held every time.
export const VILLAGER_EVENT = 'minecraft:spawn_from_village';
export const jobEvent = job => `minecraft:become_${job}`;

// Bedrock's bed `direction`: the way from the foot to the head. 0 south, 1 west, 2 north, 3 east.
export const BED_DIRECTION = Object.freeze({ south: 0, west: 1, north: 2, east: 3 });
// Bedrock's stair `weirdo_direction`: the way the stair climbs (checked on BDS 1.26.66.1).
export const STAIR_DIRECTION = Object.freeze({ east: 0, west: 1, south: 2, north: 3 });
const DIRS = Object.freeze({
  north: Object.freeze({ x: 0, z: -1 }), south: Object.freeze({ x: 0, z: 1 }),
  east: Object.freeze({ x: 1, z: 0 }), west: Object.freeze({ x: -1, z: 0 }),
});
const nameOf = vector => Object.keys(DIRS).find(name => DIRS[name].x === vector.x && DIRS[name].z === vector.z);

// The buildings: what each is, its size (`width` along its front, `depth` back from it), and who
// lives there. Every building is the home of one villager.
export const BUILDINGS = Object.freeze([
  { kind: 'library', width: 9, depth: 7, job: 'librarian', station: 'minecraft:lectern', beds: 1 },
  { kind: 'smithy', width: 7, depth: 6, job: 'weaponsmith', station: 'minecraft:grindstone', beds: 1, chest: 'chests/village/village_weaponsmith' },
  { kind: 'house', width: 7, depth: 5, job: 'farmer', station: 'minecraft:composter', beds: 2 },
  { kind: 'house', width: 7, depth: 5, job: 'farmer', station: 'minecraft:composter', beds: 2 },
  { kind: 'house', width: 5, depth: 5, job: 'fletcher', station: 'minecraft:fletching_table', beds: 1 },
  { kind: 'house', width: 5, depth: 5, job: 'cleric', station: 'minecraft:brewing_stand', beds: 1 },
  { kind: 'house', width: 5, depth: 5, job: 'armorer', station: 'minecraft:blast_furnace', beds: 1, chest: 'chests/village/village_armorer' },
  { kind: 'house', width: 5, depth: 5, job: 'toolsmith', station: 'minecraft:smithing_table', beds: 1, chest: 'chests/village/village_toolsmith' },
  { kind: 'house', width: 5, depth: 5, job: 'mason', station: 'minecraft:stonecutter_block', beds: 1 },
].map(building => Object.freeze(building)));

// A field: 13 x 9 with a log edge; inside, three rows of crops either side of two water trenches,
// so every farmland block is within four of water.
export const FIELD = Object.freeze({ width: 13, depth: 9 });
export const FIELD_COUNT = Object.freeze({ min: 2, max: 3 });
export const CROPS = Object.freeze(['minecraft:wheat', 'minecraft:carrots', 'minecraft:potatoes', 'minecraft:beetroot']);
// The pen: 7 x 7 of fence with a gate in its south side, and a few animals of one kind.
export const PEN = Object.freeze({ size: 7, animals: 4 });
export const PEN_ANIMALS = Object.freeze(['minecraft:cow', 'minecraft:sheep', 'minecraft:pig', 'minecraft:chicken']);
export const BELL = Object.freeze({ x: -3, z: -3 });
export const GOLEM = Object.freeze({ x: 3, z: 3 });
const MAX_ATTEMPTS = 40;
const LAMP_SPACING = 7;

// ---- the plan: where everything goes, in blocks from the centre ---------------------------------

const rect = (x0, z0, x1, z1) => Object.freeze({ x0: Math.min(x0, x1), z0: Math.min(z0, z1), x1: Math.max(x0, x1), z1: Math.max(z0, z1) });
const cellsOf = r => {
  const cells = [];
  for (let x = r.x0; x <= r.x1; x += 1) {
    for (let z = r.z0; z <= r.z1; z += 1) {
      cells.push([x, z]);
    }
  }
  return cells;
};
const inArea = r => r.x0 >= AREA.min && r.z0 >= AREA.min && r.x1 <= AREA.max && r.z1 <= AREA.max;
const overlaps = (a, b) => a.x0 <= b.x1 && b.x0 <= a.x1 && a.z0 <= b.z1 && b.z0 <= a.z1;

function createGrid() {
  const taken = new Set();
  const key = (x, z) => `${x},${z}`;
  return {
    isFree: r => inArea(r) && cellsOf(r).every(([x, z]) => !taken.has(key(x, z))),
    take: r => cellsOf(r).forEach(([x, z]) => taken.add(key(x, z))),
    has: (x, z) => taken.has(key(x, z)),
  };
}

// A path leaving the plaza: `toWorld` turns (along, across) into blocks from the centre.
const LEAVING = Object.freeze({
  west: (along, across) => ({ x: -along, z: across }),
  east: (along, across) => ({ x: along, z: across }),
  north: (along, across) => ({ x: across, z: -along }),
});
function band(toWorld, a0, a1, c0, c1) {
  const p = toWorld(a0, c0);
  const q = toWorld(a1, c1);
  return rect(p.x, p.z, q.x, q.z);
}

// The paths: three wide, from the plaza to near the edge, each with a bend and maybe a branch.
function planRoads(random) {
  const roads = [rect(-1, PLAZA_HALF + 1, 1, 18)]; // south, to the arrival
  for (const toWorld of Object.values(LEAVING)) {
    const bendAt = random.int(PLAZA_HALF + 5, 14);
    const shift = random.chance(0.75) ? random.pick([-1, 1]) * random.int(3, 7) : 0;
    roads.push(band(toWorld, PLAZA_HALF + 1, bendAt + 1, -1, 1));
    if (shift) {
      roads.push(band(toWorld, bendAt - 1, bendAt + 1, Math.min(0, shift) - 1, Math.max(0, shift) + 1));
    }
    roads.push(band(toWorld, bendAt - 1, ROAD_END, shift - 1, shift + 1));
    if (random.chance(0.6)) {
      const at = random.int(bendAt + 4, ROAD_END - 4);
      const side = random.pick([-1, 1]);
      const length = random.int(7, 13);
      const branch = band(toWorld, at - 1, at + 1, shift + side * 2, shift + side * length);
      const clipped = rect(
        Math.max(branch.x0, -ROAD_END), Math.max(branch.z0, -ROAD_END),
        Math.min(branch.x1, ROAD_END), Math.min(branch.z1, ROAD_END),
      );
      if (!overlaps(clipped, ARRIVAL_ZONE) && !overlaps(clipped, rect(-PLAZA_HALF, -PLAZA_HALF, PLAZA_HALF, PLAZA_HALF))) {
        roads.push(clipped);
      }
    }
  }
  return roads;
}

// A building's frame: `origin` is the middle of its front wall, `facing` the way its door looks
// (towards the path). Cells go `u` along the front and `v` back from it.
function frameOf({ x, z, facing }) {
  const out = DIRS[facing];
  const back = { x: -out.x, z: -out.z };
  const along = { x: -out.z, z: out.x };
  return (u, v) => ({ x: x + u * along.x + v * back.x, z: z + u * along.z + v * back.z });
}
function footprint(spec, placement, margin) {
  const cell = frameOf(placement);
  const half = (spec.width - 1) / 2;
  const a = cell(-half - margin, -margin);
  const b = cell(half + margin, spec.depth - 1 + margin);
  return rect(a.x, a.z, b.x, b.z);
}

// Every spot along a path where a building could face it: its door step on the path's edge.
function frontages(roads, grid) {
  const spots = [];
  const seen = new Set();
  for (const road of roads) {
    for (const [x, z] of cellsOf(road)) {
      for (const [facing, out] of Object.entries(DIRS)) {
        const step = { x: x - out.x, z: z - out.z };
        if (grid.has(step.x, step.z)) {
          continue; // still on a path
        }
        const key = `${step.x - out.x},${step.z - out.z},${facing}`;
        if (!seen.has(key)) {
          seen.add(key);
          spots.push(Object.freeze({ x: step.x - out.x, z: step.z - out.z, facing }));
        }
      }
    }
  }
  return spots;
}

function tryPlan(random) {
  const grid = createGrid();
  grid.take(rect(-PLAZA_HALF, -PLAZA_HALF, PLAZA_HALF, PLAZA_HALF));
  grid.take(ARRIVAL_ZONE);
  const roads = planRoads(random);
  roads.forEach(road => grid.take(road));
  const spots = frontages(roads, grid);
  const order = [BUILDINGS[0], BUILDINGS[1], ...random.shuffle(BUILDINGS.slice(2))];
  const buildings = [];
  for (const spec of order) {
    const choice = random.shuffle(spots).find(spot => grid.isFree(footprint(spec, spot, 1)));
    if (!choice) {
      return null;
    }
    grid.take(footprint(spec, choice, 1));
    buildings.push(Object.freeze({ ...spec, x: choice.x, z: choice.z, facing: choice.facing }));
  }
  const fields = [];
  const crops = random.shuffle(CROPS);
  for (let attempt = 0; attempt < 400 && fields.length < FIELD_COUNT.max; attempt += 1) {
    const turned = random.chance(0.5);
    const [w, d] = turned ? [FIELD.depth, FIELD.width] : [FIELD.width, FIELD.depth];
    const x0 = random.int(AREA.min + 1, AREA.max - w);
    const z0 = random.int(AREA.min + 1, AREA.max - d);
    const outer = rect(x0, z0, x0 + w - 1, z0 + d - 1);
    const margin = rect(outer.x0 - 1, outer.z0 - 1, outer.x1 + 1, outer.z1 + 1);
    if (grid.isFree(margin)) {
      grid.take(margin);
      fields.push(Object.freeze({ ...outer, turned, crops: Object.freeze([crops[fields.length % crops.length], crops[(fields.length + 1) % crops.length]]) }));
    }
  }
  if (fields.length < FIELD_COUNT.min) {
    return null;
  }
  let pen = null;
  for (let attempt = 0; attempt < 400 && !pen; attempt += 1) {
    const x0 = random.int(AREA.min + 1, AREA.max - PEN.size);
    const z0 = random.int(AREA.min + 1, AREA.max - PEN.size);
    const outer = rect(x0, z0, x0 + PEN.size - 1, z0 + PEN.size - 1);
    const margin = rect(outer.x0 - 1, outer.z0 - 1, outer.x1 + 1, outer.z1 + 1);
    if (grid.isFree(margin)) {
      grid.take(margin);
      pen = Object.freeze({ ...outer, animal: random.pick(PEN_ANIMALS) });
    }
  }
  if (!pen) {
    return null;
  }
  // Lamp posts along the paths, on free ground beside them.
  const lamps = [];
  for (const road of roads) {
    for (const [x, z] of cellsOf(road)) {
      if ((x + z) % LAMP_SPACING !== 0) {
        continue;
      }
      for (const out of Object.values(DIRS)) {
        const spot = rect(x + out.x, z + out.z, x + out.x, z + out.z);
        if (!grid.has(spot.x0, spot.z0) && grid.isFree(spot) && !lamps.some(lamp => Math.abs(lamp.x - spot.x0) + Math.abs(lamp.z - spot.z0) < LAMP_SPACING)) {
          grid.take(spot);
          lamps.push(Object.freeze({ x: spot.x0, z: spot.z0 }));
          break;
        }
      }
    }
  }
  return Object.freeze({
    roads: Object.freeze(roads), buildings: Object.freeze(buildings), fields: Object.freeze(fields), pen, lamps: Object.freeze(lamps),
  });
}

// The plan for a seed: the first attempt that fits every building, two fields, and the pen.
export function villagePlan(seed) {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const plan = tryPlan(createRandom(deriveSeed(seed, 'village', attempt)));
    if (plan) {
      return plan;
    }
  }
  throw new Error(`No village fits seed ${seed}.`);
}

// ---- the blocks -----------------------------------------------------------------------------

// A building's blocks in its own frame: `at(u, dy, v)` with dy 0 the ground.
function framed(base, placement) {
  const cell = frameOf(placement);
  return (u, dy, v) => {
    const { x, z } = cell(u, v);
    return { x: base.x + x, y: base.y + dy, z: base.z + z };
  };
}
const towards = (placement, inward) => {
  const out = DIRS[placement.facing];
  return nameOf(inward ? { x: -out.x, z: -out.z } : out);
};

// A pitched roof over walls `depth` deep: stairs climbing from the front and the back to a ridge
// along the width, one block of overhang all round, and the gable ends filled in.
function roof(at, spec, placement, { stairs, ridge, gable }) {
  const steps = [];
  const half = (spec.width - 1) / 2;
  const last = spec.depth - 1;
  const heightAt = v => (v < 0 || v > last ? 3 : 4 + Math.min(v, last - v));
  const middle = last % 2 === 0 ? last / 2 : null;
  for (let v = -1; v <= last + 1; v += 1) {
    for (let u = -half - 1; u <= half + 1; u += 1) {
      if (v === middle) {
        steps.push(block(at(u, heightAt(v), v), ridge));
      } else {
        const climbsBack = v < last / 2;
        steps.push(block(at(u, heightAt(v), v), stairs, { weirdo_direction: STAIR_DIRECTION[towards(placement, climbsBack)], upside_down_bit: false }));
      }
    }
  }
  for (const u of [-half, half]) {
    for (let v = 1; v < last; v += 1) {
      if (heightAt(v) > 4) {
        steps.push(fill(at(u, 4, v), at(u, heightAt(v) - 1, v), gable));
      }
    }
  }
  const top = middle ?? Math.floor(last / 2);
  steps.push(block(at(0, heightAt(top) - 1, top), 'minecraft:lantern', { hanging: true }));
  return steps;
}

function walls(at, spec, { wall, corner, window }) {
  const half = (spec.width - 1) / 2;
  const last = spec.depth - 1;
  const steps = [
    fill(at(-half, 0, 0), at(half, 0, last), FLOOR),
    fill(at(-half, 1, 0), at(half, 3, 0), wall),
    fill(at(-half, 1, last), at(half, 3, last), wall),
    fill(at(-half, 1, 1), at(-half, 3, last - 1), wall),
    fill(at(half, 1, 1), at(half, 3, last - 1), wall),
  ];
  for (const [u, v] of [[-half, 0], [half, 0], [-half, last], [half, last]]) {
    steps.push(fill(at(u, 1, v), at(u, 3, v), corner));
  }
  for (let v = 1; v < last; v += 2) {
    steps.push(block(at(-half, 2, v), window), block(at(half, 2, v), window));
  }
  for (let u = 1 - half; u < half; u += 3) {
    steps.push(block(at(u, 2, last), window));
  }
  return steps;
}

function door(at, placement) {
  const states = { 'minecraft:cardinal_direction': towards(placement, false), door_hinge_bit: false, open_bit: false };
  return [
    fill(at(0, 1, 0), at(0, 2, 0), AIR),
    block(at(0, 1, 0), 'minecraft:wooden_door', { ...states, upper_block_bit: false }),
    block(at(0, 2, 0), 'minecraft:wooden_door', { ...states, upper_block_bit: true }),
    block(at(0, 0, -1), PATH),
  ];
}

// A bed with its head towards the back wall, its foot at (u, v).
function bed(at, placement, u, v) {
  const direction = BED_DIRECTION[towards(placement, true)];
  return [
    block(at(u, 1, v), 'minecraft:bed', { direction, head_piece_bit: false, occupied_bit: false }),
    block(at(u, 1, v + 1), 'minecraft:bed', { direction, head_piece_bit: true, occupied_bit: false }),
  ];
}

function chest(at, placement, u, v, table) {
  const spot = at(u, 1, v);
  return [block(spot, 'minecraft:chest', { 'minecraft:cardinal_direction': towards(placement, false) }), loot(spot, table)];
}

// An oak house: cobblestone floor, plank walls with log corners, glass panes, a door, a pitched
// roof, the beds against the back wall, the workstation in the back corner opposite.
function house(at, spec, placement) {
  const half = (spec.width - 1) / 2;
  const last = spec.depth - 1;
  const steps = [...walls(at, spec, { wall: PLANKS, corner: LOG, window: 'minecraft:glass_pane' })];
  steps.push(...door(at, placement));
  for (let index = 0; index < spec.beds; index += 1) {
    steps.push(...bed(at, placement, 1 - half + index, last - 2));
  }
  steps.push(block(at(half - 1, 1, last - 1), spec.station));
  if (spec.chest) {
    steps.push(...chest(at, placement, half - 1, 1, spec.chest));
  }
  steps.push(...roof(at, spec, placement, { stairs: 'minecraft:oak_stairs', ridge: PLANKS, gable: PLANKS }));
  return steps;
}

// The library: shelves of books along the back and both sides, the lectern in the middle.
function library(at, spec, placement) {
  const half = (spec.width - 1) / 2;
  const last = spec.depth - 1;
  const steps = [...walls(at, spec, { wall: PLANKS, corner: LOG, window: 'minecraft:glass_pane' })];
  steps.push(...door(at, placement));
  steps.push(fill(at(1 - half, 1, last - 1), at(half - 1, 2, last - 1), 'minecraft:bookshelf'));
  steps.push(fill(at(1 - half, 1, 3), at(1 - half, 2, last - 2), 'minecraft:bookshelf'));
  steps.push(fill(at(half - 1, 1, 3), at(half - 1, 2, last - 2), 'minecraft:bookshelf'));
  steps.push(block(at(0, 1, 3), spec.station, { 'minecraft:cardinal_direction': towards(placement, false) }));
  steps.push(...bed(at, placement, half - 2, 2));
  steps.push(...roof(at, spec, placement, { stairs: 'minecraft:oak_stairs', ridge: PLANKS, gable: PLANKS }));
  return steps;
}

// The weaponsmith's smithy: stone brick walls with iron bars for windows, two lava pits behind
// bars, two furnaces, the grindstone, and the weaponsmith's chest.
function smithy(at, spec, placement) {
  const half = (spec.width - 1) / 2;
  const last = spec.depth - 1;
  const steps = [...walls(at, spec, { wall: 'minecraft:stone_bricks', corner: 'minecraft:cobblestone', window: 'minecraft:iron_bars' })];
  steps.push(...door(at, placement));
  const pit = 1 - half;
  steps.push(block(at(pit, 0, last - 2), 'minecraft:lava'), block(at(pit, 0, last - 1), 'minecraft:lava'));
  steps.push(block(at(pit, 1, last - 3), 'minecraft:iron_bars'), block(at(pit + 1, 1, last - 3), 'minecraft:iron_bars'));
  steps.push(block(at(pit + 1, 1, last - 2), 'minecraft:iron_bars'), block(at(pit + 1, 1, last - 1), 'minecraft:iron_bars'));
  const facing = { 'minecraft:cardinal_direction': towards(placement, false) };
  steps.push(block(at(half - 1, 1, last - 1), 'minecraft:furnace', facing), block(at(half - 2, 1, last - 1), 'minecraft:furnace', facing));
  steps.push(block(at(half - 1, 1, last - 2), spec.station));
  steps.push(...chest(at, placement, half - 1, 1, spec.chest));
  steps.push(...bed(at, placement, 0, last - 2));
  steps.push(...roof(at, spec, placement, { stairs: 'minecraft:stone_brick_stairs', ridge: 'minecraft:stone_bricks', gable: 'minecraft:stone_bricks' }));
  return steps;
}

const BUILDERS = Object.freeze({ house, library, smithy });

// Where a building's villager starts: just inside the door.
export function villagerSpot(base, building) {
  return framed(base, building)(0, 1, 1);
}

function field(base, spec) {
  const steps = [fill(offset(base, spec.x0, 0, spec.z0), offset(base, spec.x1, 0, spec.z1), LOG)];
  // Trenches run the long way; rows of crops lie either side of them.
  for (let x = spec.x0 + 1; x < spec.x1; x += 1) {
    for (let z = spec.z0 + 1; z < spec.z1; z += 1) {
      const across = spec.turned ? z - spec.z0 - 1 : x - spec.x0 - 1;
      const at = offset(base, x, 0, z);
      if (across % 4 === 3) {
        steps.push(block(at, 'minecraft:water'));
      } else {
        steps.push(block(at, 'minecraft:farmland', { moisturized_amount: 7 }));
        steps.push(block({ ...at, y: at.y + 1 }, across < 4 ? spec.crops[0] : spec.crops[1], { growth: 7 }));
      }
    }
  }
  return steps;
}

// The fountain: a cobblestone basin of water with a pillar spilling water from its top, lanterns on
// its corners, on a plaza of path.
function fountain(base) {
  const r = FOUNTAIN_HALF;
  const steps = [fill(offset(base, -PLAZA_HALF, 0, -PLAZA_HALF), offset(base, PLAZA_HALF, 0, PLAZA_HALF), PATH)];
  steps.push(fill(offset(base, -r, 0, -r), offset(base, r, 1, r), FLOOR));
  steps.push(fill(offset(base, 1 - r, 1, 1 - r), offset(base, r - 1, 1, r - 1), 'minecraft:water'));
  steps.push(fill(offset(base, 0, 1, 0), offset(base, 0, 3, 0), FLOOR));
  steps.push(block(offset(base, 0, 4, 0), 'minecraft:water'));
  for (const [dx, dz] of [[-r, -r], [-r, r], [r, -r], [r, r]]) {
    steps.push(block(offset(base, dx, 2, dz), 'minecraft:lantern'));
  }
  return steps;
}

function pen(base, spec) {
  const steps = [];
  const [lo, hi] = [{ x: spec.x0, z: spec.z0 }, { x: spec.x1, z: spec.z1 }];
  steps.push(fill(offset(base, lo.x, 1, lo.z), offset(base, hi.x, 1, lo.z), FENCE));
  steps.push(fill(offset(base, lo.x, 1, hi.z), offset(base, hi.x, 1, hi.z), FENCE));
  steps.push(fill(offset(base, lo.x, 1, lo.z + 1), offset(base, lo.x, 1, hi.z - 1), FENCE));
  steps.push(fill(offset(base, hi.x, 1, lo.z + 1), offset(base, hi.x, 1, hi.z - 1), FENCE));
  const middle = Math.floor((lo.x + hi.x) / 2);
  steps.push(block(offset(base, middle, 1, hi.z), 'minecraft:fence_gate', { 'minecraft:cardinal_direction': 'south', in_wall_bit: false, open_bit: false }));
  steps.push(block(offset(base, lo.x + 1, 1, lo.z + 1), 'minecraft:hay_block'));
  return steps;
}

export const village = Object.freeze({
  layout: centre => surfaceLayout(centre, GROUND),
  plan: seed => villagePlan(seed),
  steps(centre, expedition, seed) {
    const layout = this.layout(centre);
    const plan = villagePlan(seed);
    const base = { ...centre, y: GROUND };
    const steps = [...platform(centre, HILL)];
    for (const road of plan.roads) {
      steps.push(fill(offset(base, road.x0, 0, road.z0), offset(base, road.x1, 0, road.z1), PATH));
    }
    steps.push(...fountain(base));
    steps.push(block(offset(base, BELL.x, 1, BELL.z), 'minecraft:bell', { attachment: 'standing', direction: 0, toggle_bit: false }));
    for (const building of plan.buildings) {
      steps.push(...BUILDERS[building.kind](framed(base, building), building, building));
    }
    for (const spec of plan.fields) {
      steps.push(...field(base, spec));
    }
    steps.push(...pen(base, plan.pen));
    for (const lamp of plan.lamps) {
      steps.push(fill(offset(base, lamp.x, 1, lamp.z), offset(base, lamp.x, 2, lamp.z), FENCE));
      steps.push(block(offset(base, lamp.x, 3, lamp.z), 'minecraft:lantern'));
    }
    // A fence round the edge of the ground: past it is the void, and villagers wander.
    const [lo, hi] = [-HILL.half, HILL.half - 1];
    steps.push(fill(offset(base, lo, 1, lo), offset(base, hi, 1, lo), FENCE));
    steps.push(fill(offset(base, lo, 1, hi), offset(base, hi, 1, hi), FENCE));
    steps.push(fill(offset(base, lo, 1, lo + 1), offset(base, lo, 1, hi - 1), FENCE));
    steps.push(fill(offset(base, hi, 1, lo + 1), offset(base, hi, 1, hi - 1), FENCE));
    steps.push(...exitSteps(layout));
    // Its own mobs last, once the houses stand: a villager in each house, the pen's animals, and
    // the iron golem.
    for (const building of plan.buildings) {
      const spot = villagerSpot(base, building);
      steps.push(mob({ x: spot.x + 0.5, y: spot.y, z: spot.z + 0.5 }, VILLAGER_TYPE, VILLAGER_EVENT, jobEvent(building.job)));
    }
    for (let index = 0; index < PEN.animals; index += 1) {
      const x = plan.pen.x0 + 2 + (index % 2) * 2;
      const z = plan.pen.z0 + 2 + Math.floor(index / 2) * 2;
      steps.push(mob({ x: base.x + x + 0.5, y: GROUND + 1, z: base.z + z + 0.5 }, plan.pen.animal));
    }
    steps.push(mob({ x: base.x + GOLEM.x + 0.5, y: GROUND + 1, z: base.z + GOLEM.z + 0.5 }, 'minecraft:iron_golem'));
    return steps;
  },
});
