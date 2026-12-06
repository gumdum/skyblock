import { BUILD_AREA } from '../../../domain/challenges/challenge-catalog.js';

// Bedrock adapters for the challenges add-on: counting what a player carries, giving rewards
// (dropped at their feet when the inventory is full), counting placed blocks around them, and
// reading and spending their experience levels (Rank Up).

const findPlayer = (world, playerId) => world.getPlayers().find(player => player.id === playerId) ?? null;

export function createInventories({ world, ItemStack, log }) {
  return Object.freeze({
    counts(playerId, itemIds) {
      const wanted = new Set(itemIds);
      const counts = {};
      const container = findPlayer(world, playerId)?.getComponent('minecraft:inventory')?.container;
      if (!container) {
        return counts;
      }
      for (let slot = 0; slot < container.size; slot += 1) {
        const item = container.getItem(slot);
        if (item && wanted.has(item.typeId)) {
          counts[item.typeId] = (counts[item.typeId] ?? 0) + item.amount;
        }
      }
      return counts;
    },

    give(playerId, items) {
      const player = findPlayer(world, playerId);
      if (!player) {
        throw new Error('That player is no longer online.');
      }
      const container = player.getComponent('minecraft:inventory')?.container;
      for (const { item, count } of items) {
        let left = count;
        while (left > 0) {
          const probe = new ItemStack(item, 1);
          const amount = Math.min(left, probe.maxAmount ?? 64);
          left -= amount;
          const stack = amount === 1 ? probe : new ItemStack(item, amount);
          const leftover = container ? container.addItem(stack) : stack;
          if (leftover) {
            try {
              player.dimension.spawnItem(leftover, player.location);
            } catch (error) {
              log?.warn(`Could not drop ${leftover.amount} ${item} for ${player.name}: ${error}`);
            }
          }
        }
      }
    },
  });
}

// Counts the wanted blocks in the build area round the player (domain BUILD_AREA). Run only when a
// player opens a tier page with build challenges or taps one. Bedrock's own block search finds the
// wanted blocks in one call; reading the box block by block is the fallback.
export const BUILD_REACH = BUILD_AREA.reach;
const BELOW = BUILD_AREA.below;
const ABOVE = BUILD_AREA.above;

function searchCounts(dimension, BlockVolume, min, max, blockIds) {
  const found = dimension.getBlocks(new BlockVolume(min, max), { includeTypes: [...blockIds] }, false);
  const counts = {};
  for (const location of found.getBlockLocationIterator()) {
    const typeId = dimension.getBlock(location)?.typeId;
    if (typeId) {
      counts[typeId] = (counts[typeId] ?? 0) + 1;
    }
  }
  return counts;
}

export function createSurroundings({ world, BlockVolume = null, log = null }) {
  let searchBroken = false;
  return Object.freeze({
    blockCounts(playerId, blockIds) {
      const player = findPlayer(world, playerId);
      if (!player) {
        return null;
      }
      const x0 = Math.floor(player.location.x);
      const y0 = Math.floor(player.location.y);
      const z0 = Math.floor(player.location.z);
      const answer = counts => ({ counts, position: { x: x0, y: y0, z: z0 }, dimensionId: player.dimension.id });
      if (BlockVolume && !searchBroken && typeof player.dimension.getBlocks === 'function') {
        try {
          return answer(searchCounts(player.dimension, BlockVolume,
            { x: x0 - BUILD_REACH, y: y0 - BELOW, z: z0 - BUILD_REACH }, { x: x0 + BUILD_REACH, y: y0 + ABOVE, z: z0 + BUILD_REACH }, blockIds));
        } catch (error) {
          // Partly unloaded, or out of the world's height: read block by block instead.
          if (!/unloaded|outside|bounds|height/i.test(String(error))) {
            searchBroken = true;
            log?.warn(`Block search failed, counting block by block from now on: ${error}`);
          }
        }
      }
      const wanted = new Set(blockIds);
      const counts = {};
      for (let x = x0 - BUILD_REACH; x <= x0 + BUILD_REACH; x += 1) {
        for (let z = z0 - BUILD_REACH; z <= z0 + BUILD_REACH; z += 1) {
          for (let y = y0 - BELOW; y <= y0 + ABOVE; y += 1) {
            let block;
            try {
              block = player.dimension.getBlock({ x, y, z });
            } catch {
              block = undefined;
            }
            if (block && wanted.has(block.typeId)) {
              counts[block.typeId] = (counts[block.typeId] ?? 0) + 1;
            }
          }
        }
      }
      return answer(counts);
    },
  });
}

export function createExperience({ world }) {
  return Object.freeze({
    levelOf(playerId) {
      const level = findPlayer(world, playerId)?.level;
      return Number.isInteger(level) ? level : 0;
    },

    spendLevels(playerId, levels) {
      const player = findPlayer(world, playerId);
      if (!player) {
        throw new Error('That player is no longer online.');
      }
      if (levels > 0) {
        player.addLevels(-levels);
      }
    },
  });
}
