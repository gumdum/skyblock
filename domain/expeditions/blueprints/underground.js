// Expeditions buried in the ground, the way the overworld would hide them: Bedrock's own trial
// chambers and trail ruins (jigsaw structures), its amethyst geode feature, and our dungeon.
// Players arrive on the ground above and take the stairway down. The ground is bedrock once the
// structure is in (see bedrockGround), so the stairway is the only way down, and it stops at the
// structure's own walls: players break in themselves.
import { createRandom, deriveSeed } from '../../shared/value-objects/seeded-random.js';
import {
  bedrockGround, block, exitSteps, hill, hillBounds, loot, offset, room, solidBox, stairway, structure, surfaceLayout,
} from './blueprint-kit.js';

// The configured monster spawners the add-on ships (see expedition_structures.py), weighted the
// way vanilla dungeons are: half zombies, a quarter each skeletons and spiders.
export const DUNGEON_SPAWNERS = Object.freeze(['zombie', 'zombie', 'skeleton', 'spider']);
export const spawnerStructure = mob => `gumdum_expeditions:spawner_${mob}`;

// Trial chambers reach about 122 x 52 x 108 blocks; the hill around them is 128 across.
const CHAMBER_HILL = Object.freeze({ half: 64, bottom: 10, top: 76 });
export const trialChamber = Object.freeze({
  layout: centre => surfaceLayout(centre, CHAMBER_HILL.top),
  steps(centre, expedition) {
    const layout = this.layout(centre);
    const { min, max } = hillBounds(centre, CHAMBER_HILL);
    return [
      ...hill(centre, CHAMBER_HILL),
      { op: 'jigsaw', at: offset(centre, 0, -24, 0), structure: expedition.structure },
      ...stairway({ x: max.x, y: CHAMBER_HILL.top, z: centre.z }, -1, centre.y - 24, centre.x),
      ...bedrockGround(min, max),
      ...exitSteps(layout),
    ];
  },
});

// Trail ruins are about 26 x 19 x 52 and full of suspicious gravel, which needs ground under it.
const RUINS_HILL = Object.freeze({ half: 56, bottom: 28, top: 62, core: 'minecraft:dirt', under: 'minecraft:coarse_dirt' });
export const trailRuins = Object.freeze({
  layout: centre => surfaceLayout(centre, RUINS_HILL.top),
  steps(centre, expedition) {
    const layout = this.layout(centre);
    const { min, max } = hillBounds(centre, RUINS_HILL);
    return [
      ...hill(centre, RUINS_HILL),
      { op: 'jigsaw', at: offset(centre, 0, -18, 0), structure: expedition.structure },
      ...stairway({ x: max.x, y: RUINS_HILL.top, z: centre.z }, -1, centre.y - 18, centre.x),
      ...bedrockGround(min, max),
      ...exitSteps(layout),
    ];
  },
});

const GEODE_HILL = Object.freeze({ half: 20, bottom: 30, top: 62 });
export const amethystGeode = Object.freeze({
  layout: centre => surfaceLayout(centre, GEODE_HILL.top),
  steps(centre, expedition) {
    const layout = this.layout(centre);
    const { min, max } = hillBounds(centre, GEODE_HILL);
    return [
      ...hill(centre, GEODE_HILL),
      { op: 'feature', at: offset(centre, 0, -18, 0), name: expedition.feature, fallbackBlock: 'minecraft:amethyst_block' },
      ...stairway({ x: max.x, y: GEODE_HILL.top, z: centre.z }, -1, centre.y - 19, centre.x - 8),
      ...bedrockGround(min, max),
      ...exitSteps(layout),
    ];
  },
});

// A vanilla-style dungeon: a cobblestone room with a mossy floor, two loot chests, and a monster
// spawner in the middle, sixteen blocks down. The stairway ends at its east wall.
const DUNGEON_HILL = Object.freeze({ half: 20, bottom: 36, top: 62 });
export const dungeon = Object.freeze({
  layout: centre => surfaceLayout(centre, DUNGEON_HILL.top),
  steps(centre, expedition, seed) {
    const random = createRandom(deriveSeed(seed, 'dungeon'));
    const layout = this.layout(centre);
    const { min, max } = hillBounds(centre, DUNGEON_HILL);
    return [
      ...hill(centre, DUNGEON_HILL),
      ...room(offset(centre, -4, -18, -4), offset(centre, 4, -13, 4), 'minecraft:cobblestone'),
      ...solidBox(offset(centre, -4, -18, -4), offset(centre, 4, -18, 4), 'minecraft:mossy_cobblestone'),
      block(offset(centre, -3, -17, 3), 'minecraft:chest'),
      loot(offset(centre, -3, -17, 3), 'chests/simple_dungeon'),
      block(offset(centre, 3, -17, -3), 'minecraft:chest'),
      loot(offset(centre, 3, -17, -3), 'chests/simple_dungeon'),
      structure(offset(centre, 0, -17, 0), spawnerStructure(random.pick(DUNGEON_SPAWNERS))),
      ...stairway({ x: max.x, y: DUNGEON_HILL.top, z: centre.z }, -1, centre.y - 18, centre.x + 4),
      ...bedrockGround(min, max),
      ...exitSteps(layout),
    ];
  },
});
