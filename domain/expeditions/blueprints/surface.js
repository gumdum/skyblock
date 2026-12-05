// Expeditions that stand on the ground: a ruined Nether portal on its own scrap of netherrack, and an
// abandoned camp. Both are our own builds, varied by the instance's seed so no two parties see
// quite the same one.
import { treeBlocks } from '../../islands/tree-shapes.js';
import { createRandom, deriveSeed } from '../../shared/value-objects/seeded-random.js';
import { block, exitSteps, fill, hill, loot, offset, surfaceLayout } from './blueprint-kit.js';

const GROUND = 63;
export const PLATFORM_RADIUS = 8;
const LAVA = Object.freeze([[-5, 2], [-5, 3], [-4, 3]]);

export const ruinedPortal = Object.freeze({
  // A scrap of netherrack floating in the void: arrive on its south edge, exit just behind.
  layout: centre => surfaceLayout(centre, GROUND, {}, { arrivalDz: 4, exitDz: 7 }),
  steps(centre, expedition, seed) {
    const random = createRandom(deriveSeed(seed, 'ruined_portal'));
    const layout = this.layout(centre);
    const ground = { ...centre, y: GROUND };
    const steps = [];
    // Only Nether things to take: netherrack, magma, obsidian, gold, lava, and the chest.
    // Each layer down is narrower, so it hangs like a piece torn out of the Nether.
    for (const [dy, radius] of [[0, PLATFORM_RADIUS], [-1, PLATFORM_RADIUS - 1], [-2, PLATFORM_RADIUS - 3], [-3, PLATFORM_RADIUS - 5]]) {
      for (let dx = -PLATFORM_RADIUS; dx <= PLATFORM_RADIUS; dx += 1) {
        for (let dz = -PLATFORM_RADIUS; dz <= PLATFORM_RADIUS; dz += 1) {
          if (Math.hypot(dx, dz) > radius) {
            continue;
          }
          // Magma burns, so none where players arrive and walk to the exit.
          const magma = dy === 0 && dz < 2 && random.chance(0.12);
          steps.push(block(offset(ground, dx, dy, dz), magma ? 'minecraft:magma' : 'minecraft:netherrack'));
        }
      }
    }
    // A small lava pool set into the netherrack, walled in on every side.
    for (const [dx, dz] of LAVA) {
      steps.push(block(offset(ground, dx, 0, dz), 'minecraft:lava'));
    }
    // The frame: 4 wide and 5 tall, some blocks crying, some missing.
    for (let dx = -1; dx <= 2; dx += 1) {
      for (let dy = 1; dy <= 5; dy += 1) {
        const edge = dx === -1 || dx === 2 || dy === 1 || dy === 5;
        if (!edge || random.chance(0.25)) {
          continue;
        }
        steps.push(block(offset(ground, dx, dy, -2), random.chance(0.3) ? 'minecraft:crying_obsidian' : 'minecraft:obsidian'));
      }
    }
    // Fallen pieces, a little gold, and the chest.
    steps.push(block(offset(ground, -3, 1, 1), 'minecraft:obsidian'));
    steps.push(block(offset(ground, 3, 1, 2), 'minecraft:crying_obsidian'));
    steps.push(block(offset(ground, -4, 1, -1), 'minecraft:gold_block'));
    steps.push(block(offset(ground, 4, 1, 0), 'minecraft:chest'));
    steps.push(loot(offset(ground, 4, 1, 0), 'chests/ruined_portal'));
    steps.push(...exitSteps(layout));
    return steps;
  },
});

const TENT_COLOURS = ['minecraft:white_wool', 'minecraft:brown_wool', 'minecraft:green_wool'];

function tent(ground, dx, dz, wool) {
  const steps = [];
  for (let step = 0; step < 4; step += 1) {
    steps.push(block(offset(ground, dx - 1, 1, dz + step), wool));
    steps.push(block(offset(ground, dx + 1, 1, dz + step), wool));
    steps.push(block(offset(ground, dx, 2, dz + step), wool));
  }
  return steps;
}

export const camp = Object.freeze({
  layout: centre => surfaceLayout(centre, GROUND),
  steps(centre, expedition, seed) {
    const random = createRandom(deriveSeed(seed, 'camp'));
    const layout = this.layout(centre);
    const ground = { ...centre, y: GROUND };
    const steps = [...hill(centre, { half: 20, bottom: 52, top: GROUND, surface: 'minecraft:grass_block' })];
    // A ring of spruce round the clearing.
    for (let index = 0; index < 8; index += 1) {
      const angle = (index / 8) * Math.PI * 2 + random.range(-0.2, 0.2);
      const distance = random.range(12, 16);
      const tx = Math.round(Math.sin(angle) * distance);
      const tz = Math.round(Math.cos(angle) * distance);
      if (tz > 8 && Math.abs(tx) < 4) {
        continue; // keep the path to the exit clear
      }
      for (const part of treeBlocks('spruce', random.fork(`tree-${index}`))) {
        steps.push(block(offset(ground, tx + part.dx, part.dy, tz + part.dz), part.block));
      }
    }
    // The fire, seats, tents, a lantern post, and what was left behind.
    steps.push(block(offset(ground, 0, 1, 0), 'minecraft:campfire'));
    steps.push(fill(offset(ground, -2, 1, -1), offset(ground, -2, 1, 1), 'minecraft:stripped_spruce_log'));
    steps.push(fill(offset(ground, 2, 1, -1), offset(ground, 2, 1, 1), 'minecraft:stripped_spruce_log'));
    steps.push(...tent(ground, -6, -6, random.pick(TENT_COLOURS)));
    steps.push(...tent(ground, 6, -7, random.pick(TENT_COLOURS)));
    steps.push(fill(offset(ground, 3, 1, 4), offset(ground, 3, 2, 4), 'minecraft:spruce_fence'));
    steps.push(block(offset(ground, 3, 3, 4), 'minecraft:lantern'));
    steps.push(block(offset(ground, -6, 1, -3), 'minecraft:chest'));
    steps.push(loot(offset(ground, -6, 1, -3), 'chests/village/village_taiga_house'));
    steps.push(block(offset(ground, 6, 1, -4), 'minecraft:barrel'));
    steps.push(loot(offset(ground, 6, 1, -4), 'chests/village/village_plains_house'));
    steps.push(...exitSteps(layout));
    return steps;
  },
});
