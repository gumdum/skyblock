// Removes every creature, item, and other non-player entity inside a volume, for clearing retired
// islands. Refuses unloaded chunks, like the block writer.
import { WriteResult } from '../../../application/ports/ports.js';

export function createCreatureSweeper({ dimension, log }) {
  return Object.freeze({
    clear({ min, max }) {
      try {
        if (!dimension.isChunkLoaded(min) || !dimension.isChunkLoaded(max)) {
          return WriteResult.UNLOADED;
        }
      } catch {
        return WriteResult.UNLOADED;
      }
      let entities = [];
      try {
        entities = dimension.getEntities({
          location: min,
          volume: { x: max.x - min.x + 1, y: max.y - min.y + 1, z: max.z - min.z + 1 },
          excludeTypes: ['minecraft:player'],
        });
      } catch (error) {
        log?.warn(`Could not list creatures to clear: ${error}`);
        return WriteResult.SKIPPED;
      }
      for (const entity of entities) {
        try {
          if (entity.typeId !== 'minecraft:player') {
            entity.remove();
          }
        } catch {
          // Already gone, or not removable; nothing more to do.
        }
      }
      return WriteResult.OK;
    },
  });
}
