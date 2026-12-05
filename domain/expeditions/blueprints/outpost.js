// The pillager outpost: our own build, since Bedrock will not place its outpost structure from a
// script (see PHASE-2). A watchtower of dark oak and birch on a grassy hill, after the vanilla
// outposts: a ground floor with a door facing the arrival, a first floor with fence windows, and
// a lookout deck under a roof, joined by a ladder. The deck holds the outpost's loot chest and
// its captain. An allay waits in a fenced cage beside the tower. Pillagers keep coming round the
// tower while the party is inside (MOB_RULES in expedition-mobs.js). The ground ends as bedrock,
// like every expedition's.
import { createRandom, deriveSeed } from '../../shared/value-objects/seeded-random.js';
import { bedrockGround, block, exitSteps, fill, hill, hillBounds, loot, mob, offset, surfaceLayout } from './blueprint-kit.js';

const GROUND = 63;
const HILL = Object.freeze({ half: 20, bottom: 58, top: GROUND });
export const TOWER_HALF = 3;
export const FIRST_FLOOR = 5;
export const DECK_FLOOR = 10;
export const ROOF = 15;
export const CAGE = Object.freeze({ dx: 8, dz: 0 });
export const CHEST = Object.freeze({ dx: -2, dz: 2 });
export const CAPTAIN = Object.freeze({ dx: 1, dz: 1 });
// Bedrock 1.26 refuses 'type<event>' in spawnEntity; the event goes in the spawn options.
export const CAPTAIN_EVENT = 'minecraft:spawn_as_illager_captain';
// Open ground round the tower where pillagers appear.
export const PILLAGER_SPOTS = Object.freeze([[-6, 0], [0, -6], [-5, -5], [5, -4], [-5, 5]]);

const LOG = 'minecraft:dark_oak_log';
const PLANKS = 'minecraft:dark_oak_planks';
const WALL = 'minecraft:birch_planks';
const FENCE = 'minecraft:dark_oak_fence';
// facing_direction 3 faces south, so the ladder hangs on the north wall just behind it.
const LADDER = Object.freeze({ facing_direction: 3 });

// The tower's four walls between its corner pillars, from dy0 to dy1.
function walls(base, dy0, dy1, id) {
  const h = TOWER_HALF;
  return [
    fill(offset(base, -h + 1, dy0, -h), offset(base, h - 1, dy1, -h), id),
    fill(offset(base, -h + 1, dy0, h), offset(base, h - 1, dy1, h), id),
    fill(offset(base, -h, dy0, -h + 1), offset(base, -h, dy1, h - 1), id),
    fill(offset(base, h, dy0, -h + 1), offset(base, h, dy1, h - 1), id),
  ];
}

function tower(base) {
  const h = TOWER_HALF;
  const steps = [fill(offset(base, -h, 0, -h), offset(base, h, 0, h), 'minecraft:cobblestone')];
  steps.push(...walls(base, 1, FIRST_FLOOR - 1, WALL));
  steps.push(fill(offset(base, 0, 1, h), offset(base, 0, 2, h), 'minecraft:air'));
  steps.push(fill(offset(base, -h, FIRST_FLOOR, -h), offset(base, h, FIRST_FLOOR, h), PLANKS));
  steps.push(...walls(base, FIRST_FLOOR + 1, DECK_FLOOR - 1, WALL));
  // Fence windows on three sides; the north wall stays solid for the ladder.
  for (const [dx, dz] of [[0, h], [-h, 0], [h, 0]]) {
    steps.push(fill(offset(base, dx, FIRST_FLOOR + 2, dz), offset(base, dx, FIRST_FLOOR + 3, dz), FENCE));
  }
  steps.push(fill(offset(base, -h, DECK_FLOOR, -h), offset(base, h, DECK_FLOOR, h), PLANKS));
  steps.push(...walls(base, DECK_FLOOR + 1, DECK_FLOOR + 1, FENCE));
  // Corner pillars after the floors, so they run unbroken from the ground to the roof.
  for (const [sx, sz] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) {
    steps.push(fill(offset(base, sx * h, 1, sz * h), offset(base, sx * h, ROOF - 1, sz * h), LOG));
  }
  steps.push(fill(offset(base, -h - 1, ROOF, -h - 1), offset(base, h + 1, ROOF, h + 1), PLANKS));
  steps.push(block(offset(base, 0, DECK_FLOOR + 3, 0), 'minecraft:lantern'));
  // A ladder from the ground floor up through both floors to the deck.
  for (let dy = 1; dy <= DECK_FLOOR; dy += 1) {
    steps.push(block(offset(base, 0, dy, -(h - 1)), 'minecraft:ladder', LADDER));
  }
  const chest = offset(base, CHEST.dx, DECK_FLOOR + 1, CHEST.dz);
  steps.push(block(chest, 'minecraft:chest'));
  steps.push(loot(chest, 'chests/pillager_outpost'));
  return steps;
}

// A 3 x 3 fence cage two blocks high with a plank lid.
function cage(base) {
  const steps = [];
  for (let x = -1; x <= 1; x += 1) {
    for (let z = -1; z <= 1; z += 1) {
      if (x || z) {
        steps.push(fill(offset(base, CAGE.dx + x, 1, CAGE.dz + z), offset(base, CAGE.dx + x, 2, CAGE.dz + z), FENCE));
      }
    }
  }
  steps.push(fill(offset(base, CAGE.dx - 1, 3, CAGE.dz - 1), offset(base, CAGE.dx + 1, 3, CAGE.dz + 1), PLANKS));
  return steps;
}

export const pillagerOutpost = Object.freeze({
  layout: centre => surfaceLayout(centre, GROUND, {
    anchors: Object.freeze(PILLAGER_SPOTS.map(([dx, dz]) => Object.freeze(offset({ ...centre, y: GROUND }, dx, 1, dz)))),
  }),
  steps(centre, expedition, seed) {
    const random = createRandom(deriveSeed(seed, 'pillager_outpost'));
    const layout = this.layout(centre);
    const base = { ...centre, y: GROUND };
    const steps = [...hill(centre, HILL)];
    steps.push(...tower(base));
    steps.push(...cage(base));
    // Pumpkins and hay round the yard, a few more or fewer for each copy.
    for (const [dx, dz] of [[-7, 5], [-6, 7], [-8, 3]]) {
      if (random.chance(0.7)) {
        steps.push(block(offset(base, dx, 1, dz), 'minecraft:pumpkin'));
      }
    }
    steps.push(block(offset(base, 6, 1, -7), 'minecraft:hay_block'));
    steps.push(block(offset(base, 7, 1, -6), 'minecraft:hay_block'));
    steps.push(block(offset(base, 6, 2, -7), 'minecraft:hay_block'));
    const { min, max } = hillBounds(centre, HILL);
    steps.push(...bedrockGround(min, max));
    steps.push(...exitSteps(layout));
    // Its own mobs last, once there is ground and a cage to hold them: the allay and the captain.
    steps.push(mob({ x: base.x + CAGE.dx + 0.5, y: GROUND + 1, z: base.z + CAGE.dz + 0.5 }, 'minecraft:allay'));
    steps.push(mob({ x: base.x + CAPTAIN.dx + 0.5, y: GROUND + DECK_FLOOR + 1, z: base.z + CAPTAIN.dz + 0.5 }, 'minecraft:pillager', CAPTAIN_EVENT));
    return steps;
  },
});
