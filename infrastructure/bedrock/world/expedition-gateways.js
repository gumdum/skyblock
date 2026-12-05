// Bedrock adapter for the expeditions add-on: counting and adding an expedition's monsters, and
// reading which End portal frames hold an eye.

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
