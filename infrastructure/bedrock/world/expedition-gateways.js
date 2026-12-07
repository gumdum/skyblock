// Bedrock adapter for the expeditions add-on: counting and adding an expedition's monsters, the
// light where one would appear, reading which End portal frames hold an eye, taking Nether portals
// out of an expedition, and moving villagers home from the Village's exit pad.
import { isVillager } from '../../../domain/expeditions/villager-trips.js';

export function countMobsNear(dimension, location, radius, types) {
  try {
    return dimension.getEntities({ location, maxDistance: radius }).filter(entity => types.includes(entity.typeId)).length;
  } catch {
    return Infinity; // unloaded: add nothing
  }
}

// The light at a spot (torches, lanterns, and the sky together), or null where it cannot be read.
export function lightAt(dimension, location) {
  try {
    return dimension.getLightLevel(location);
  } catch {
    return null;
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

// The villagers inside a box ({ min, max }, whole blocks), riding a boat or not.
export function villagersIn(dimension, box) {
  try {
    const volume = { x: box.max.x - box.min.x + 1, y: box.max.y - box.min.y + 1, z: box.max.z - box.min.z + 1 };
    return dimension.getEntities({ location: box.min, volume }).filter(entity => entity.isValid !== false && isVillager(entity.typeId));
  } catch {
    return [];
  }
}

// Moves one villager to `landing` (out of its boat first) and drops the expedition's tag, so it is
// an ordinary villager at home. Returns whether it moved.
export function sendVillager(entity, landing, dimension, log) {
  try {
    const boat = entity.getComponent?.('minecraft:riding')?.entityRidingOn;
    boat?.getComponent?.('minecraft:rideable')?.ejectRider?.(entity);
    entity.teleport(landing, { dimension });
    if (entity.hasTag?.(EXPEDITION_MOB_TAG)) {
      entity.removeTag(EXPEDITION_MOB_TAG);
    }
    return true;
  } catch (error) {
    log?.warn(`Could not send a villager home: ${error}`);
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
