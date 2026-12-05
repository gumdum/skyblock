// What nobody takes home from an expedition: its ground (Gumdum, 2026-12-05). Every expedition
// stands on one block of real ground (grass, sand) with bedrock under it, and that ground cannot be
// broken or blown up, nor turned into something that can: hoed farmland, shovelled paths,
// trampled dirt, mud. The lock goes by the kind of block anywhere in a copy, so a block a sticky
// piston pulls out of place is still locked; the price is that ground a player brings in stays too.
// A copy may name spots that are meant to be dug (`layout.digSpots`): the shipwreck's buried
// treasure.
export const LOCKED_GROUND = Object.freeze([
  'minecraft:grass_block', 'minecraft:dirt', 'minecraft:coarse_dirt', 'minecraft:farmland',
  'minecraft:grass_path', 'minecraft:dirt_path', 'minecraft:dirt_with_roots', 'minecraft:podzol',
  'minecraft:mycelium', 'minecraft:mud', 'minecraft:sand', 'minecraft:red_sand',
]);

const sameBlock = (a, b) => ['x', 'y', 'z'].every(axis => Math.floor(a[axis]) === Math.floor(b[axis]));

// Whether nobody may break (or blow up) a block of this type at this spot in a copy of `expedition`
// laid out as `layout`.
export function isLockedGround(expedition, layout, position, typeId) {
  if (!expedition || !position) {
    return false;
  }
  if (!LOCKED_GROUND.includes(typeId) && !expedition.lockedBlocks?.includes(typeId)) {
    return false;
  }
  return !(layout?.digSpots ?? []).some(spot => sameBlock(spot, position));
}
