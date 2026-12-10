// Reads block type ids for home pad landings (application/services/landing-queue.js): null where
// the chunk is not loaded, so nobody is moved onto blocks nobody has seen.
const AIR = 'minecraft:air';

export function createBlockReader({ dimension }) {
  return Object.freeze({
    typeAt(position) {
      try {
        if (!dimension.isChunkLoaded(position)) {
          return null;
        }
        // In a loaded chunk, no block means outside the world's height: nothing to stand on or in.
        return dimension.getBlock(position)?.typeId ?? AIR;
      } catch {
        return null;
      }
    },
  });
}
