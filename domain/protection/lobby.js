// The lobby pad at the world origin is where new and restarting players wait. Nobody may
// break it, or the next arrival would fall into the void.

export const LOBBY_SPAWN = Object.freeze({ x: 0.5, y: 64, z: 0.5 });
export const LOBBY_PROTECTED_RADIUS = 6;
export const LOBBY_PROTECTED_HEIGHT = [60, 72];

// Bedrock scatters first spawns by the spawnradius game rule; over a void anything but 0 can
// drop a new player off the 7x7 pad.
export const LOBBY_SPAWN_RADIUS = 0;
export const LOBBY_PAD_Y = 63;
export const LOBBY_PAD_HALF = 3;
// The lobby's chunks stay loaded so arriving players always land on a solid pad.
export const LOBBY_AREA = Object.freeze({ min: { x: -16, y: 0, z: -16 }, max: { x: 15, y: 0, z: 15 } });

// A 7x7 stone pad with a grass centre, one block under the spawn point. Rewritten at every
// start, which also repairs it.
export function lobbyPadSteps() {
  const steps = [];
  for (let x = -LOBBY_PAD_HALF; x <= LOBBY_PAD_HALF; x += 1) {
    steps.push({ op: 'fill', from: { x, y: LOBBY_PAD_Y, z: -LOBBY_PAD_HALF }, to: { x, y: LOBBY_PAD_Y, z: LOBBY_PAD_HALF }, block: 'minecraft:stone' });
  }
  steps.push({ op: 'block', at: { x: 0, y: LOBBY_PAD_Y, z: 0 }, block: 'minecraft:grass_block' });
  return steps;
}

export function isProtectedLobbyBlock(location) {
  return Math.abs(location.x) <= LOBBY_PROTECTED_RADIUS
    && Math.abs(location.z) <= LOBBY_PROTECTED_RADIUS
    && location.y >= LOBBY_PROTECTED_HEIGHT[0]
    && location.y <= LOBBY_PROTECTED_HEIGHT[1];
}
