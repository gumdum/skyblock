// A player in bed: whether they sleep, and waking them alone (a fade to black, standing beside the
// bed, night vision until sunrise). Teleporting a sleeping player is what gets them out of bed.

// Places to stand around a bed, nearest first: beside it at the bed's level, then a block up or down.
const AROUND = [];
for (const dy of [0, 1, -1]) {
  for (let radius = 1; radius <= 2; radius += 1) {
    for (let dx = -radius; dx <= radius; dx += 1) {
      for (let dz = -radius; dz <= radius; dz += 1) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) === radius) {
          AROUND.push({ dx, dy, dz });
        }
      }
    }
  }
}
const BED_TOP = 0.5625;

export function createSleepGateway({ log }) {
  function isClear(block) {
    return Boolean(block) && (block.isAir || block.typeId === 'minecraft:light_block');
  }

  function isFloor(block) {
    return Boolean(block) && !block.isAir && !block.isLiquid;
  }

  // Beside the bed if there is room, else on top of it.
  function standingSpot(player) {
    const bed = { x: Math.floor(player.location.x), y: Math.floor(player.location.y), z: Math.floor(player.location.z) };
    for (const { dx, dy, dz } of AROUND) {
      const at = { x: bed.x + dx, y: bed.y + dy, z: bed.z + dz };
      try {
        const dimension = player.dimension;
        if (isFloor(dimension.getBlock({ ...at, y: at.y - 1 })) && isClear(dimension.getBlock(at)) && isClear(dimension.getBlock({ ...at, y: at.y + 1 }))) {
          return { x: at.x + 0.5, y: at.y, z: at.z + 0.5 };
        }
      } catch {
        // An unloaded block is no place to stand.
      }
    }
    return { x: player.location.x, y: bed.y + BED_TOP, z: player.location.z };
  }

  return Object.freeze({
    isSleeping(player) {
      try {
        return Boolean(player.isSleeping);
      } catch {
        return false;
      }
    },
    fade(player) {
      try {
        player.camera.fade({ fadeTime: { fadeInTime: 0.5, holdTime: 1, fadeOutTime: 0.8 }, fadeColor: { red: 0, green: 0, blue: 0 } });
      } catch (error) {
        log?.warn(`Sleep fade for ${player.name}: ${error}`);
      }
    },
    wake(player) {
      try {
        player.teleport(standingSpot(player), { dimension: player.dimension, keepVelocity: false });
        return true;
      } catch (error) {
        log?.warn(`Could not wake ${player.name}: ${error}`);
        return false;
      }
    },
    nightVision(player, ticks) {
      if (!(ticks > 0)) {
        return;
      }
      try {
        player.addEffect('night_vision', ticks, { amplifier: 0, showParticles: false });
      } catch (error) {
        log?.warn(`Night vision for ${player.name}: ${error}`);
      }
    },
  });
}
