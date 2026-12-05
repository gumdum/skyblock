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

// Counts the wanted blocks in a box around the player: BUILD_REACH blocks each way across, a little
// less below than above. Only run when a player asks to complete a build challenge.
export const BUILD_REACH = 8;
const BELOW = 4;
const ABOVE = 6;

export function createSurroundings({ world }) {
  return Object.freeze({
    blockCounts(playerId, blockIds) {
      const player = findPlayer(world, playerId);
      if (!player) {
        return null;
      }
      const wanted = new Set(blockIds);
      const counts = {};
      const x0 = Math.floor(player.location.x);
      const y0 = Math.floor(player.location.y);
      const z0 = Math.floor(player.location.z);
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
      return { counts, position: { x: x0, y: y0, z: z0 }, dimensionId: player.dimension.id };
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
