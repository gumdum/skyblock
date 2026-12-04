// Expeditions buried in the ground, the way the overworld would hide them: Bedrock's own trial
// chambers and trail ruins (jigsaw structures), its amethyst geode feature, and our dungeon.
// Players arrive on the grass above and dig down to find them.
import { block, exitSteps, hill, loot, offset, room, solidBox, surfaceLayout } from './blueprint-kit.js';

// Trial chambers reach about 122 x 52 x 108 blocks; the hill around them is 128 across.
export const trialChamber = Object.freeze({
  layout: centre => surfaceLayout(centre, 76),
  steps(centre, expedition) {
    const layout = this.layout(centre);
    return [
      ...hill(centre, { half: 64, bottom: 10, top: 76 }),
      { op: 'jigsaw', at: offset(centre, 0, -24, 0), structure: expedition.structure },
      ...exitSteps(layout),
    ];
  },
});

// Trail ruins are about 26 x 19 x 52 and full of suspicious gravel, which needs ground under it.
export const trailRuins = Object.freeze({
  layout: centre => surfaceLayout(centre, 62),
  steps(centre, expedition) {
    const layout = this.layout(centre);
    return [
      ...hill(centre, { half: 56, bottom: 28, top: 62, core: 'minecraft:dirt', under: 'minecraft:coarse_dirt' }),
      { op: 'jigsaw', at: offset(centre, 0, -18, 0), structure: expedition.structure },
      ...exitSteps(layout),
    ];
  },
});

export const amethystGeode = Object.freeze({
  layout: centre => surfaceLayout(centre, 62),
  steps(centre, expedition) {
    const layout = this.layout(centre);
    return [
      ...hill(centre, { half: 20, bottom: 30, top: 62 }),
      { op: 'feature', at: offset(centre, 0, -18, 0), name: expedition.feature, fallbackBlock: 'minecraft:amethyst_block' },
      // A hint on the grass above it.
      block(offset(centre, 0, -1, 0), 'minecraft:amethyst_block'),
      block(offset(centre, 0, 0, 0), 'minecraft:amethyst_cluster'),
      ...exitSteps(layout),
    ];
  },
});

// A vanilla-style dungeon: a cobblestone room with a mossy floor and two loot chests, ten blocks
// under the grass. Its monsters come from the expedition's spawn rule (see expedition-mobs.js).
export const dungeon = Object.freeze({
  layout(centre) {
    return surfaceLayout(centre, 62, {
      anchors: Object.freeze([offset(centre, -2, -17, -2), offset(centre, 2, -17, 2), offset(centre, 2, -17, -2), offset(centre, -2, -17, 2)]),
    });
  },
  steps(centre) {
    const layout = this.layout(centre);
    return [
      ...hill(centre, { half: 20, bottom: 36, top: 62 }),
      ...room(offset(centre, -4, -18, -4), offset(centre, 4, -13, 4), 'minecraft:cobblestone'),
      ...solidBox(offset(centre, -4, -18, -4), offset(centre, 4, -18, 4), 'minecraft:mossy_cobblestone'),
      block(offset(centre, -3, -17, 3), 'minecraft:chest'),
      loot(offset(centre, -3, -17, 3), 'chests/simple_dungeon'),
      block(offset(centre, 3, -17, -3), 'minecraft:chest'),
      loot(offset(centre, 3, -17, -3), 'chests/simple_dungeon'),
      // A mossy patch on the grass marks the spot.
      ...solidBox(offset(centre, -1, -2, -1), offset(centre, 1, -2, 1), 'minecraft:mossy_cobblestone'),
      ...exitSteps(layout),
    ];
  },
});
