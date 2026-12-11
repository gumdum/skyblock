// Which logs grow into trees, and which leaves grow on each. A tree is felled only through logs of
// the one type that was chopped (so an oak never takes a spruce house next to it), and only when
// natural leaves of that wood touch it. Leaves a player places carry persistent_bit, so a log
// build dressed with leaves is still not a tree. Stripped logs, wood blocks, and the Nether's
// stems are not here, so they are never felled.

const M = id => `minecraft:${id}`;

export const TREE_LEAVES = Object.freeze({
  // Azalea trees grow oak logs under azalea leaves.
  [M('oak_log')]: Object.freeze([M('oak_leaves'), M('azalea_leaves'), M('azalea_leaves_flowered')]),
  [M('spruce_log')]: Object.freeze([M('spruce_leaves')]),
  [M('birch_log')]: Object.freeze([M('birch_leaves')]),
  [M('jungle_log')]: Object.freeze([M('jungle_leaves')]),
  [M('acacia_log')]: Object.freeze([M('acacia_leaves')]),
  [M('dark_oak_log')]: Object.freeze([M('dark_oak_leaves')]),
  [M('mangrove_log')]: Object.freeze([M('mangrove_leaves')]),
  [M('cherry_log')]: Object.freeze([M('cherry_leaves')]),
  [M('pale_oak_log')]: Object.freeze([M('pale_oak_leaves')]),
  [M('poplar_log')]: Object.freeze([M('red_poplar_leaves'), M('orange_poplar_leaves'), M('yellow_poplar_leaves')]),
});

export function isTreeLog(typeId) {
  return Object.hasOwn(TREE_LEAVES, typeId);
}

// block: { typeId, states } as read from the world, or null.
export function isNaturalLeafOf(logTypeId, block) {
  const leaves = TREE_LEAVES[logTypeId];
  return Boolean(leaves && block && leaves.includes(block.typeId) && block.states?.persistent_bit !== true);
}

// Every axe, from wood to netherite; a pickaxe is not one.
export function isAxe(itemTypeId) {
  return typeof itemTypeId === 'string' && /^[a-z0-9_.-]+:[a-z0-9_]*_axe$/.test(itemTypeId) && !itemTypeId.endsWith('_pickaxe');
}
