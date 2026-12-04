// Bedrock adapter for the ore generators add-on: counting and taking what a player carries.
// Taking checks everything first, so a failed upgrade never takes half the cost.
import { createInventories } from './challenge-gateways.js';

const findPlayer = (world, playerId) => world.getPlayers().find(player => player.id === playerId) ?? null;

export function createCarried({ world, ItemStack, log }) {
  const inventories = createInventories({ world, ItemStack, log });
  return Object.freeze({
    counts: inventories.counts,

    take(playerId, items) {
      const container = findPlayer(world, playerId)?.getComponent('minecraft:inventory')?.container;
      if (!container) {
        throw new Error('That player is no longer online.');
      }
      const have = inventories.counts(playerId, items.map(line => line.item));
      const short = items.find(({ item, count }) => (have[item] ?? 0) < count);
      if (short) {
        throw new Error(`You no longer have enough ${short.item.replace('minecraft:', '').replace(/_/g, ' ')}.`);
      }
      for (const { item, count } of items) {
        let left = count;
        for (let slot = 0; slot < container.size && left > 0; slot += 1) {
          const stack = container.getItem(slot);
          if (!stack || stack.typeId !== item) {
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
  });
}
