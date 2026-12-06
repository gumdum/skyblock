// Bedrock side of island wildlife top-ups (application/use-cases/island-wildlife): players, the top
// block of a column, light, the time of day, animals nearby, and spawning a kept animal with its
// biome's spawn event and colour.
const OVERWORLD = 'minecraft:overworld';

export function createWildlifeWorld({ world, log = null }) {
  const overworld = () => world.getDimension(OVERWORLD);
  let propertyWarned = false;

  return Object.freeze({
    players() {
      return world.getPlayers().map(player => ({ id: player.id, position: player.location, dimensionId: player.dimension.id }));
    },

    // The highest block of a column, or null where the chunk is not loaded or there is nothing.
    topBlock({ x, z }) {
      try {
        const block = overworld().getTopmostBlock({ x, z });
        return block?.isValid && block.typeId !== 'minecraft:air' ? { typeId: block.typeId, y: block.location.y } : null;
      } catch {
        return null;
      }
    },

    lightAt(location) {
      try {
        return overworld().getLightLevel(location);
      } catch {
        return null;
      }
    },

    // Unknown time counts as night, when no animal needs adding.
    timeOfDay() {
      try {
        return world.getTimeOfDay();
      } catch {
        return 18000;
      }
    },

    animalsNear(position, radius, typeIds) {
      const wanted = new Set(typeIds);
      try {
        return overworld()
          .getEntities({ location: position, maxDistance: radius })
          .filter(entity => wanted.has(entity.typeId))
          .map(entity => ({ typeId: entity.typeId, position: entity.location }));
      } catch {
        return [];
      }
    },

    // Spawns one animal, kept (it stays when nobody is near, like the island's first animals)
    // unless persistent is false, as for monsters.
    spawn(typeId, location, { event, properties, persistent = true } = {}) {
      let entity;
      try {
        entity = overworld().spawnEntity(typeId, location, { initialPersistence: persistent !== false, ...(event ? { spawnEvent: event } : {}) });
      } catch (error) {
        log?.warn(`Wildlife: could not spawn ${typeId}: ${error}`);
        return false;
      }
      for (const [name, value] of Object.entries(properties ?? {})) {
        try {
          entity.setProperty(name, value);
        } catch (error) {
          if (!propertyWarned) {
            propertyWarned = true;
            log?.warn(`Wildlife: could not set ${name} on ${typeId}: ${error}`);
          }
        }
      }
      return true;
    },
  });
}
