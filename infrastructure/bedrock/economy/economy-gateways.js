// Bedrock adapters for the economy add-on: what players carry (plain items only for payments),
// shop chests' stock and moving goods out of them with everything on them, price signs, and
// counting a clearing plot's chests.
import { createInventories } from '../players/challenge-gateways.js';

const findPlayer = (world, playerId) => world.getPlayers().find(player => player.id === playerId && player.isValid !== false) ?? null;

// A stack with nothing special about it: no name, lore, enchantments, or wear. Only these count
// as payment, so the Shop Till can keep payments as plain counts.
export function isPlainStack(stack) {
  if (!stack) {
    return false;
  }
  try {
    if (stack.nameTag) {
      return false;
    }
    const lore = typeof stack.getLore === 'function' ? stack.getLore() : stack.lore;
    if (Array.isArray(lore) && lore.length) {
      return false;
    }
    const enchantments = stack.getComponent?.('minecraft:enchantable')?.getEnchantments?.();
    if (Array.isArray(enchantments) && enchantments.length) {
      return false;
    }
    const damage = stack.getComponent?.('minecraft:durability')?.damage;
    return !(Number.isFinite(damage) && damage > 0);
  } catch {
    return false;
  }
}

function playerContainer(world, playerId) {
  return findPlayer(world, playerId)?.getComponent('minecraft:inventory')?.container ?? null;
}

export function createPlainCarried({ world, ItemStack, log }) {
  const inventories = createInventories({ world, ItemStack, log });

  function counts(playerId, itemIds) {
    const wanted = new Set(itemIds);
    const found = {};
    const container = playerContainer(world, playerId);
    if (!container) {
      return found;
    }
    for (let slot = 0; slot < container.size; slot += 1) {
      const stack = container.getItem(slot);
      if (stack && wanted.has(stack.typeId) && isPlainStack(stack)) {
        found[stack.typeId] = (found[stack.typeId] ?? 0) + stack.amount;
      }
    }
    return found;
  }

  return Object.freeze({
    counts,
    give: inventories.give,

    // Plain stacks only, all or nothing.
    take(playerId, items) {
      const container = playerContainer(world, playerId);
      if (!container) {
        throw new Error('That player is no longer online.');
      }
      const have = counts(playerId, items.map(line => line.item));
      const short = items.find(({ item, count }) => (have[item] ?? 0) < count);
      if (short) {
        throw new Error(`You no longer have enough ${short.item.replace('minecraft:', '').replace(/_/g, ' ')}.`);
      }
      for (const { item, count } of items) {
        let left = count;
        for (let slot = 0; slot < container.size && left > 0; slot += 1) {
          const stack = container.getItem(slot);
          if (!stack || stack.typeId !== item || !isPlainStack(stack)) {
            continue;
          }
          if (stack.amount <= left) {
            left -= stack.amount;
            container.setItem(slot, undefined);
          } else {
            stack.amount -= left;
            left = 0;
            container.setItem(slot, stack);
          }
        }
      }
    },

    // The plain kinds of item a player carries, for choosing what a shop is paid in.
    plainKinds(playerId) {
      const container = playerContainer(world, playerId);
      const kinds = new Set();
      for (let slot = 0; container && slot < container.size; slot += 1) {
        const stack = container.getItem(slot);
        if (stack && isPlainStack(stack)) {
          kinds.add(stack.typeId);
        }
      }
      return [...kinds];
    },
  });
}

const SIGN_SIDES = Object.freeze([[0, 1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]]);

export function createShopChests({ world, dimension, log }) {
  const containerAt = at => {
    try {
      return dimension.getBlock(at)?.getComponent('minecraft:inventory')?.container ?? null;
    } catch {
      return null; // unloaded
    }
  };

  return Object.freeze({
    stock(at, item) {
      const container = containerAt(at);
      let count = 0;
      for (let slot = 0; container && slot < container.size; slot += 1) {
        const stack = container.getItem(slot);
        if (stack?.typeId === item) {
          count += stack.amount;
        }
      }
      return count;
    },

    // The kinds of item in a chest, for choosing what it sells.
    kinds(at) {
      const container = containerAt(at);
      const kinds = new Set();
      for (let slot = 0; container && slot < container.size; slot += 1) {
        const stack = container.getItem(slot);
        if (stack) {
          kinds.add(stack.typeId);
        }
      }
      return [...kinds];
    },

    // Each part leaves the chest before it reaches the buyer, so a failure part way never makes
    // a copy. Whatever does not fit in the buyer's inventory lands at their feet.
    moveBundle({ at, item, count, playerId }) {
      const container = containerAt(at);
      const player = findPlayer(world, playerId);
      const bag = player?.getComponent('minecraft:inventory')?.container;
      if (!container || !bag) {
        return 0;
      }
      let moved = 0;
      for (let slot = 0; slot < container.size && moved < count; slot += 1) {
        const stack = container.getItem(slot);
        if (!stack || stack.typeId !== item) {
          continue;
        }
        const part = Math.min(count - moved, stack.amount);
        const copy = stack.clone();
        copy.amount = part;
        if (part === stack.amount) {
          container.setItem(slot, undefined);
        } else {
          stack.amount -= part;
          container.setItem(slot, stack);
        }
        moved += part;
        const leftover = bag.addItem(copy);
        if (leftover) {
          try {
            player.dimension.spawnItem(leftover, player.location);
          } catch (error) {
            log?.warn(`Could not drop ${leftover.amount} ${item} for ${player.name}: ${error}`);
          }
        }
      }
      return moved;
    },

    // A sign on top of the chest or on one of its sides, for the price.
    signNear(at) {
      for (const [dx, dy, dz] of SIGN_SIDES) {
        const spot = { x: at.x + dx, y: at.y + dy, z: at.z + dz };
        try {
          if (/sign/.test(dimension.getBlock(spot)?.typeId ?? '')) {
            return spot;
          }
        } catch {
          // unloaded: no sign
        }
      }
      return null;
    },

    writeSign(at, text) {
      try {
        const sign = dimension.getBlock(at)?.getComponent('minecraft:sign');
        if (!sign) {
          return false;
        }
        sign.setText(text);
        sign.setWaxed?.(true);
        return true;
      } catch (error) {
        log?.warn(`Could not write a price sign: ${error}`);
        return false;
      }
    },
  });
}

// Counts the plain items in every container in a box (a plot being cleared). Block by block: a
// plot's build space is 11 x 20 x 11.
export function countContainers(dimension, from, to) {
  const counts = {};
  for (let x = from.x; x <= to.x; x += 1) {
    for (let y = from.y; y <= to.y; y += 1) {
      for (let z = from.z; z <= to.z; z += 1) {
        const container = dimension.getBlock({ x, y, z })?.getComponent('minecraft:inventory')?.container;
        for (let slot = 0; container && slot < container.size; slot += 1) {
          const stack = container.getItem(slot);
          if (stack && isPlainStack(stack)) {
            counts[stack.typeId] = (counts[stack.typeId] ?? 0) + stack.amount;
          }
        }
      }
    }
  }
  return counts;
}
