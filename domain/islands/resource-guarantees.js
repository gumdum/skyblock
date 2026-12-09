// What every archipelago must contain for a bare-minimum start to be survivable, checked
// against the actual blueprint steps rather than against what themes claim to provide.

const M = id => `minecraft:${id}`;

export const REQUIRED_RESOURCES = Object.freeze({
  water: [M('water')],
  lava: [M('lava')],
  ice: [M('ice'), M('packed_ice')],
  sand: [M('sand')],
  iron: [M('iron_ore'), M('deepslate_iron_ore')],
  sugar_cane: [M('reeds')],
  'sapling:oak': [M('oak_leaves')],
  'sapling:spruce': [M('spruce_leaves')],
  'sapling:birch': [M('birch_leaves')],
  'sapling:jungle': [M('jungle_leaves')],
  'sapling:acacia': [M('acacia_leaves')],
  'sapling:dark_oak': [M('dark_oak_leaves')],
  'sapling:cherry': [M('cherry_leaves')],
  'sapling:mangrove': [M('mangrove_leaves')],
  'sapling:azalea': [M('azalea_leaves'), M('azalea_leaves_flowered')],
  'sapling:pale_oak': [M('pale_oak_leaves')],
  'sapling:poplar': [M('red_poplar_leaves'), M('orange_poplar_leaves'), M('yellow_poplar_leaves')],
});

// Needed close to home: without these nobody gets a bucket or a cobblestone generator.
export const EARLY_RESOURCES = Object.freeze(['water', 'lava', 'iron', 'sapling:oak']);

export function blocksIn(blueprints) {
  const blocks = new Set();
  for (const blueprint of blueprints) {
    for (const step of blueprint.steps) {
      if (step.block) {
        blocks.add(step.block);
      }
    }
  }
  return blocks;
}

export function missingResources(blueprints, required = Object.keys(REQUIRED_RESOURCES)) {
  const present = blocksIn(blueprints);
  return required.filter(name => !REQUIRED_RESOURCES[name].some(block => present.has(block)));
}
