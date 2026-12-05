// The dungeon: a vanilla-style room (cobblestone walls, a mossy floor, two loot chests, and a
// monster spawner in the middle) floating in the open void, so players can build a mob farm round
// the spawner (Gumdum, 2026-12-04). A bedrock walkway runs from the arrival pad to its south
// wall; players break in themselves. Nothing but the room is there to take: the pad and walkway
// are bedrock, and the void lies under all of it.
import { createRandom, deriveSeed } from '../../shared/value-objects/seeded-random.js';
import { BEDROCK, block, exitSteps, loot, offset, room, solidBox, structure, surfaceLayout } from './blueprint-kit.js';

// The configured monster spawners the add-on ships (see expedition_structures.py), weighted the
// way vanilla dungeons are: half zombies, a quarter each skeletons and spiders.
export const DUNGEON_SPAWNERS = Object.freeze(['zombie', 'zombie', 'skeleton', 'spider']);
export const spawnerStructure = mob => `gumdum_expeditions:spawner_${mob}`;

// Relative to the square's centre: the room is 9 x 6 x 9 with its floor level with the pad.
const ROOM_HALF = 4;
const ROOM_HEIGHT = 5;
const PAD = Object.freeze({ half: 3, from: 9, to: 18 }); // arrival at +12, exit pads at +16
const WALKWAY = Object.freeze({ half: 1, from: ROOM_HALF + 1, to: PAD.from - 1 });

export const dungeon = Object.freeze({
  layout: centre => surfaceLayout(centre, centre.y),
  steps(centre, expedition, seed) {
    const random = createRandom(deriveSeed(seed, 'dungeon'));
    const layout = this.layout(centre);
    const floor = centre.y;
    return [
      ...solidBox(offset(centre, -PAD.half, 0, PAD.from), offset(centre, PAD.half, 0, PAD.to), BEDROCK),
      ...solidBox(offset(centre, -WALKWAY.half, 0, WALKWAY.from), offset(centre, WALKWAY.half, 0, WALKWAY.to), BEDROCK),
      ...room(offset(centre, -ROOM_HALF, 0, -ROOM_HALF), offset(centre, ROOM_HALF, ROOM_HEIGHT, ROOM_HALF), 'minecraft:cobblestone'),
      ...solidBox(offset(centre, -ROOM_HALF, 0, -ROOM_HALF), offset(centre, ROOM_HALF, 0, ROOM_HALF), 'minecraft:mossy_cobblestone'),
      block({ x: centre.x - 3, y: floor + 1, z: centre.z + 3 }, 'minecraft:chest'),
      loot({ x: centre.x - 3, y: floor + 1, z: centre.z + 3 }, 'chests/simple_dungeon'),
      block({ x: centre.x + 3, y: floor + 1, z: centre.z - 3 }, 'minecraft:chest'),
      loot({ x: centre.x + 3, y: floor + 1, z: centre.z - 3 }, 'chests/simple_dungeon'),
      structure(offset(centre, 0, 1, 0), spawnerStructure(random.pick(DUNGEON_SPAWNERS))),
      ...exitSteps(layout),
    ];
  },
});
