// Bedrock adapter for the expeditions add-on: counting and adding an expedition's monsters,
// reading which End portal frames hold an eye, and taking Nether portals out of an expedition.

export function countMobsNear(dimension, location, radius, types) {
  try {
    return dimension.getEntities({ location, maxDistance: radius }).filter(entity => types.includes(entity.typeId)).length;
  } catch {
    return Infinity; // unloaded: add nothing
  }
}

// Mobs an expedition adds itself carry this tag, so the wild-spawn check leaves them alone.
export const EXPEDITION_MOB_TAG = 'gsb_expedition_mob';

export function spawnMob(dimension, type, location, log) {
  try {
    if (!dimension.isChunkLoaded(location)) {
      return false;
    }
    dimension.spawnEntity(type, location)?.addTag?.(EXPEDITION_MOB_TAG);
    return true;
  } catch (error) {
    log?.warn(`Could not add ${type}: ${error}`);
    return false;
  }
}

// Bedrock's biggest Nether portal is 23 x 23 inside, so a box this far round the spot a player
// went through (or came out at) holds the whole portal, and stays within one fill.
export const PORTAL_REACH = 15;

// Turns every Nether portal block near `around` to air; the frame stays. Returns how many went.
export function clearNetherPortals(dimension, BlockVolume, around, log) {
  const at = axis => Math.floor(around[axis]);
  const from = { x: at('x') - PORTAL_REACH, y: Math.max(-64, at('y') - PORTAL_REACH), z: at('z') - PORTAL_REACH };
  const to = { x: at('x') + PORTAL_REACH, y: Math.min(319, at('y') + PORTAL_REACH), z: at('z') + PORTAL_REACH };
  try {
    const cleared = dimension.fillBlocks(new BlockVolume(from, to), 'minecraft:air', { blockFilter: { includeTypes: ['minecraft:nether_portal'] } });
    return cleared?.getCapacity?.() ?? 0;
  } catch (error) {
    log?.warn(`Could not take out a Nether portal at ${from.x + PORTAL_REACH}, ${from.z + PORTAL_REACH}: ${error}`);
    return 0;
  }
}

// One entry per frame: true or false, or null where the block is not a frame or not loaded.
export function frameEyes(dimension, frames) {
  return frames.map(frame => {
    try {
      const block = dimension.getBlock(frame.at);
      return block?.typeId === 'minecraft:end_portal_frame' ? block.permutation.getState('end_portal_eye_bit') === true : null;
    } catch {
      return null;
    }
  });
}
