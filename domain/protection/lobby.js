// The lobby pad at the world origin is where new and restarting players wait. Nobody may
// break it, or the next arrival would fall into the void.

export const LOBBY_SPAWN = Object.freeze({ x: 0.5, y: 64, z: 0.5 });
export const LOBBY_PROTECTED_RADIUS = 6;
export const LOBBY_PROTECTED_HEIGHT = [60, 72];

export function isProtectedLobbyBlock(location) {
  return Math.abs(location.x) <= LOBBY_PROTECTED_RADIUS
    && Math.abs(location.z) <= LOBBY_PROTECTED_RADIUS
    && location.y >= LOBBY_PROTECTED_HEIGHT[0]
    && location.y <= LOBBY_PROTECTED_HEIGHT[1];
}
