// Bedrock adapter for the teams add-on: what stands at a warp spot, where online players are,
// and moving players (with slow falling on arrival).
import { Ground, standingBlocks } from '../../../domain/teams/island-warp.js';

function classify(dimension, location) {
  let block;
  try {
    block = dimension.getBlock(location);
  } catch {
    return null;
  }
  if (!block) {
    return null;
  }
  if (block.isAir) {
    return Ground.AIR;
  }
  return block.isLiquid ? Ground.LIQUID : Ground.SOLID;
}

// { floor, feet, head }, each a Ground value or null where the chunk is not loaded.
export function groundAt(dimension, position) {
  const spots = standingBlocks(position);
  return { floor: classify(dimension, spots.floor), feet: classify(dimension, spots.feet), head: classify(dimension, spots.head) };
}

// Creative and Spectator players (operators looking around) are never moved.
function isExempt(player) {
  try {
    return /^(creative|spectator)$/i.test(String(player.getGameMode?.() ?? ''));
  } catch {
    return false;
  }
}

export function presenceOf(world) {
  return world.getPlayers().filter(player => player.isValid).map(player => ({
    playerId: player.id,
    name: player.name,
    position: player.location,
    dimensionId: player.dimension.id,
    onGround: player.isOnGround === true,
    exempt: isExempt(player),
  }));
}

export function createMover({ world, log }) {
  const overworld = () => world.getDimension('minecraft:overworld');
  return Object.freeze({
    // location: { x, y, z, yaw? } in the overworld unless a dimension is given.
    move(player, location, { dimension, slowFallingTicks = 0 } = {}) {
      try {
        const options = { dimension: dimension ?? overworld() };
        if (Number.isFinite(location.yaw)) {
          options.rotation = { x: 0, y: location.yaw };
        }
        player.teleport({ x: location.x, y: location.y, z: location.z }, options);
        if (slowFallingTicks > 0) {
          player.addEffect('slow_falling', slowFallingTicks, { showParticles: false });
        }
        return true;
      } catch (error) {
        log.warn(`Could not move ${player?.name}: ${error}`);
        return false;
      }
    },
  });
}
