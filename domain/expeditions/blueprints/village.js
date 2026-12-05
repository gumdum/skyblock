// The village: our own build, since Bedrock will not place its villages from a script (see
// PHASE-2). A plains village on a wide hill: a cobblestone street with the bell in the middle,
// a row of houses on each side, two fields north of the houses, and an iron golem. Each house has
// a bed and a workstation (two have a spare bed for breeding); each villager starts in a house.
// The jobs buy cheap things (sticks, crops, coal, iron, paper, rotten flesh, clay), so players can
// earn the emeralds to take villagers home (domain/expeditions/villager-trips.js). The ground ends
// as bedrock, like every expedition's; the fields' farmland stays, and cannot be broken there.
import { block, bedrockGround, exitSteps, fill, hill, hillBounds, loot, mob, offset, surfaceLayout } from './blueprint-kit.js';

const GROUND = 63;
const HILL = Object.freeze({ half: 32, bottom: 58, top: GROUND });
const STREET = Object.freeze({ half: 27, halfDepth: 6 });

const PLANKS = 'minecraft:oak_planks';
const LOG = 'minecraft:oak_log';
const FLOOR = 'minecraft:cobblestone';
export const VILLAGER_TYPE = 'minecraft:villager_v2';
// Bedrock gives a plain spawn a random job, and the "spawn_<job>" events are random too (the
// throwaway test, 2026-12-05). Unemployed villagers did not take a workstation there in ten
// minutes with no player near. So each villager spawns unemployed (Bedrock's own village event)
// and is then told its house's job with "minecraft:become_<job>", which held every time.
export const VILLAGER_EVENT = 'minecraft:spawn_from_village';
export const jobEvent = job => `minecraft:become_${job}`;

// Bedrock's bed `direction`: the way from the foot to the head. 0 south, 1 west, 2 north, 3 east.
export const BED_DIRECTION = Object.freeze({ south: 0, west: 1, north: 2, east: 3 });

// The houses: centre (dx, dz), which side the door is on, the workstation, how many beds, and a
// loot chest for some. North-row doors face south onto the street; south-row doors face north.
export const HOUSES = Object.freeze([
  { dx: -21, dz: -9, door: 'south', station: 'minecraft:composter', job: 'farmer', beds: 2 },
  { dx: -7, dz: -9, door: 'south', station: 'minecraft:lectern', job: 'librarian', beds: 1, chest: 'chests/village/village_plains_house' },
  { dx: 7, dz: -9, door: 'south', station: 'minecraft:fletching_table', job: 'fletcher', beds: 1 },
  { dx: 21, dz: -9, door: 'south', station: 'minecraft:composter', job: 'farmer', beds: 2 },
  { dx: -22, dz: 9, door: 'north', station: 'minecraft:brewing_stand', job: 'cleric', beds: 1 },
  { dx: -12, dz: 9, door: 'north', station: 'minecraft:blast_furnace', job: 'armorer', beds: 1 },
  { dx: 12, dz: 9, door: 'north', station: 'minecraft:smithing_table', job: 'toolsmith', beds: 1, chest: 'chests/village/village_toolsmith' },
  { dx: 22, dz: 9, door: 'north', station: 'minecraft:stonecutter_block', job: 'mason', beds: 1 },
].map(house => Object.freeze(house)));

// Two 9 x 9 fields, each watered from its middle block (water reaches four blocks).
export const FIELDS = Object.freeze([
  Object.freeze({ dx: -12, dz: -22, crops: ['minecraft:wheat'] }),
  Object.freeze({ dx: 12, dz: -22, crops: ['minecraft:carrots', 'minecraft:potatoes'] }),
]);
export const GOLEM = Object.freeze({ dx: 4, dz: 2 });
export const BELL = Object.freeze({ dx: 0, dz: 0 });

// A house is 7 wide (x) and 5 deep (z): cobblestone floor, oak walls with log corners, glass
// panes on the sides, an open doorway, and a flat plank roof. Inside, the beds stand against the
// back wall, the workstation in the back corner opposite, and the villager starts by the door.
function house(base, spec) {
  const s = spec.door === 'south' ? 1 : -1; // +1: the front is the south (+z) side
  const at = (u, dy, v) => offset(base, spec.dx + u, dy, spec.dz + s * v);
  const steps = [];
  steps.push(fill(at(-3, 0, -2), at(3, 0, 2), FLOOR));
  steps.push(fill(at(-3, 1, -2), at(3, 3, -2), PLANKS));
  steps.push(fill(at(-3, 1, 2), at(3, 3, 2), PLANKS));
  steps.push(fill(at(-3, 1, -1), at(-3, 3, 1), PLANKS));
  steps.push(fill(at(3, 1, -1), at(3, 3, 1), PLANKS));
  for (const [u, v] of [[-3, -2], [3, -2], [-3, 2], [3, 2]]) {
    steps.push(fill(at(u, 1, v), at(u, 3, v), LOG));
  }
  steps.push(block(at(-3, 2, 0), 'minecraft:glass_pane'));
  steps.push(block(at(3, 2, 0), 'minecraft:glass_pane'));
  steps.push(block(at(0, 2, -2), 'minecraft:glass_pane'));
  steps.push(fill(at(0, 1, 2), at(0, 2, 2), 'minecraft:air'));
  steps.push(fill(at(-3, 4, -2), at(3, 4, 2), PLANKS));
  // Beds: foot in the middle row, head against the back wall.
  const direction = BED_DIRECTION[spec.door === 'south' ? 'north' : 'south'];
  for (let index = 0; index < spec.beds; index += 1) {
    const u = -2 + index;
    steps.push(block(at(u, 1, 0), 'minecraft:bed', { direction, head_piece_bit: false, occupied_bit: false }));
    steps.push(block(at(u, 1, -1), 'minecraft:bed', { direction, head_piece_bit: true, occupied_bit: false }));
  }
  steps.push(block(at(2, 1, -1), spec.station));
  if (spec.chest) {
    const chest = at(2, 1, 1);
    steps.push(block(chest, 'minecraft:chest'));
    steps.push(loot(chest, spec.chest));
  }
  steps.push(block(at(0, 4 + 1, 0), 'minecraft:lantern'));
  return steps;
}

function field(base, spec) {
  const steps = [];
  const at = (u, dy, v) => offset(base, spec.dx + u, dy, spec.dz + v);
  for (let u = -4; u <= 4; u += 1) {
    // The west five columns grow the first crop, the rest the last.
    const crop = u <= 0 ? spec.crops[0] : spec.crops.at(-1);
    for (let v = -4; v <= 4; v += 1) {
      if (u === 0 && v === 0) {
        continue;
      }
      steps.push(block(at(u, 0, v), 'minecraft:farmland', { moisturized_amount: 7 }));
      steps.push(block(at(u, 1, v), crop, { growth: 7 }));
    }
  }
  steps.push(block(at(0, 0, 0), 'minecraft:water'));
  // A log edge round the field keeps it tidy and the water in.
  steps.push(fill(at(-5, 0, -5), at(5, 0, -5), LOG), fill(at(-5, 0, 5), at(5, 0, 5), LOG));
  steps.push(fill(at(-5, 0, -4), at(-5, 0, 4), LOG), fill(at(5, 0, -4), at(5, 0, 4), LOG));
  return steps;
}

export const village = Object.freeze({
  layout: centre => surfaceLayout(centre, GROUND),
  steps(centre) {
    const layout = this.layout(centre);
    const base = { ...centre, y: GROUND };
    const steps = [...hill(centre, HILL)];
    // The street and the path south to the arrival and the exit.
    steps.push(fill(offset(base, -STREET.half, 0, -STREET.halfDepth), offset(base, STREET.half, 0, STREET.halfDepth), FLOOR));
    steps.push(fill(offset(base, -1, 0, STREET.halfDepth + 1), offset(base, 1, 0, 18), FLOOR));
    steps.push(block(offset(base, BELL.dx, 1, BELL.dz), 'minecraft:bell', { attachment: 'standing', direction: 0, toggle_bit: false }));
    for (const dx of [-14, 14]) {
      steps.push(fill(offset(base, dx, 1, 0), offset(base, dx, 2, 0), 'minecraft:oak_fence'));
      steps.push(block(offset(base, dx, 3, 0), 'minecraft:lantern'));
    }
    for (const spec of HOUSES) {
      steps.push(...house(base, spec));
    }
    for (const spec of FIELDS) {
      steps.push(...field(base, spec));
    }
    steps.push(block(offset(base, -2, 1, 3), 'minecraft:hay_block'), block(offset(base, -3, 1, 3), 'minecraft:hay_block'));
    // A fence round the edge of the hill: past it is the void, and villagers wander.
    const [lo, hi] = [-HILL.half, HILL.half - 1];
    steps.push(fill(offset(base, lo, 1, lo), offset(base, hi, 1, lo), 'minecraft:oak_fence'));
    steps.push(fill(offset(base, lo, 1, hi), offset(base, hi, 1, hi), 'minecraft:oak_fence'));
    steps.push(fill(offset(base, lo, 1, lo + 1), offset(base, lo, 1, hi - 1), 'minecraft:oak_fence'));
    steps.push(fill(offset(base, hi, 1, lo + 1), offset(base, hi, 1, hi - 1), 'minecraft:oak_fence'));
    const { min, max } = hillBounds(centre, HILL);
    steps.push(...bedrockGround(min, max));
    steps.push(...exitSteps(layout));
    // Its own mobs last, once the houses stand: a villager by each door, and the iron golem.
    for (const spec of HOUSES) {
      const s = spec.door === 'south' ? 1 : -1;
      steps.push(mob({ x: base.x + spec.dx + 0.5, y: GROUND + 1, z: base.z + spec.dz + s + 0.5 }, VILLAGER_TYPE, VILLAGER_EVENT, jobEvent(spec.job)));
    }
    steps.push(mob({ x: base.x + GOLEM.dx + 0.5, y: GROUND + 1, z: base.z + GOLEM.dz + 0.5 }, 'minecraft:iron_golem'));
    return steps;
  },
});
