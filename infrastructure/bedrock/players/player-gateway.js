// Finds online players by id and moves, messages, and marks them.

export function createPlayerGateway({ world, overworld, log }) {
  function find(playerId) {
    try {
      return world.getPlayers().find(player => player.id === playerId) ?? null;
    } catch {
      return null;
    }
  }

  function attempt(playerId, label, action) {
    const player = find(playerId);
    if (!player) {
      return false;
    }
    try {
      action(player);
      return true;
    } catch (error) {
      log?.warn(`${label} failed for ${player.name}: ${error}`);
      return false;
    }
  }

  return Object.freeze({
    find,
    isOnline: playerId => Boolean(find(playerId)),
    teleport: (playerId, location) => attempt(playerId, 'teleport', player => player.teleport(location, { dimension: overworld })),
    setSpawnPoint: (playerId, location) => attempt(playerId, 'setSpawnPoint', player => player.setSpawnPoint({
      x: Math.floor(location.x), y: Math.floor(location.y), z: Math.floor(location.z), dimension: overworld,
    })),
    notify: (playerId, text) => attempt(playerId, 'message', player => player.sendMessage(text)),
    actionBar: (player, text) => {
      try {
        player.onScreenDisplay.setActionBar(text);
      } catch {}
    },
    nameTag: (player, text) => {
      try {
        if (player.nameTag !== text) {
          player.nameTag = text;
        }
      } catch {}
    },
  });
}

// Where online players are, for keeping background work away from them.
export function createPresence({ world }) {
  return Object.freeze({
    positions() {
      try {
        return world.getPlayers().map(player => ({ ...player.location, dimensionId: player.dimension.id }));
      } catch {
        return [];
      }
    },
  });
}
