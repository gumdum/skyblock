// Expeditions buried in the ground, the way the overworld would hide them: Bedrock's own trial
// chambers and trail ruins (jigsaw structures) and its amethyst geode feature.
// Players arrive on the ground above and take the stairway down. Once the structure is in, all of
// the hill but its locked top layer of grass is bedrock (see bedrockGround), so the stairway is the
// only way down, and it stops at the structure's own walls: players break in themselves.
import {
  bedrockGround, exitSteps, hill, hillBounds, offset, stairway, surfaceLayout,
} from './blueprint-kit.js';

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
