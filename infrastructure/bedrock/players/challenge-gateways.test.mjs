import test from 'node:test';
import assert from 'node:assert/strict';

import { createInventories, createSurroundings, BUILD_REACH } from './challenge-gateways.js';

class ItemStack {
  constructor(typeId, amount = 1) {
    this.typeId = typeId;
    this.maxAmount = typeId.endsWith('bucket') ? 1 : 64;
    if (amount > this.maxAmount) {
      throw new Error('over the stack size');
    }
    this.amount = amount;
  }
}

function playerWith({ slots = 4, blocks = new Map() } = {}) {
  const items = new Array(slots).fill(undefined);
  const dropped = [];
  const player = {
    id: 'p',
    name: 'Pat',
    location: { x: 10.5, y: 64, z: -3.2 },
    dimension: {
      id: 'minecraft:overworld',
      spawnItem: item => dropped.push(item),
      getBlock: ({ x, y, z }) => (blocks.has(`${x},${y},${z}`) ? { typeId: blocks.get(`${x},${y},${z}`) } : undefined),
    },
    getComponent: () => ({
      container: {
        size: slots,
        getItem: slot => items[slot],
        addItem(item) {
          const slot = items.findIndex(entry => !entry);
          if (slot < 0) {
            return item;
          }
          items[slot] = item;
          return undefined;
        },
      },
    }),
  };
  return { player, items, dropped, world: { getPlayers: () => [player] } };
}

test('counts carried items and splits rewards into legal stacks, dropping what does not fit', () => {
  const { world, items, dropped } = playerWith({ slots: 4 });
  items[0] = new ItemStack('minecraft:oak_log', 10);
  items[1] = new ItemStack('minecraft:oak_log', 7);
  items[2] = new ItemStack('minecraft:dirt', 3);
  const inventories = createInventories({ world, ItemStack });
  assert.deepEqual(inventories.counts('p', ['minecraft:oak_log']), { 'minecraft:oak_log': 17 });
  inventories.give('p', [{ item: 'minecraft:lava_bucket', count: 2 }, { item: 'minecraft:bone_meal', count: 70 }]);
  assert.equal(items[3].typeId, 'minecraft:lava_bucket');
  assert.deepEqual(dropped.map(stack => `${stack.typeId}x${stack.amount}`), ['minecraft:lava_bucketx1', 'minecraft:bone_mealx64', 'minecraft:bone_mealx6']);
  assert.throws(() => inventories.give('gone', [{ item: 'minecraft:dirt', count: 1 }]), /no longer online/);
});

test('counts wanted blocks within reach of the player', () => {
  const blocks = new Map([
    ['10,63,-4', 'minecraft:farmland'],
    [`${10 + BUILD_REACH},64,-4`, 'minecraft:farmland'],
    [`${10 + BUILD_REACH + 1},64,-4`, 'minecraft:farmland'],
    ['9,65,-4', 'minecraft:dirt'],
  ]);
  const { world } = playerWith({ blocks });
  const around = createSurroundings({ world }).blockCounts('p', ['minecraft:farmland']);
  assert.deepEqual(around, { counts: { 'minecraft:farmland': 2 }, position: { x: 10, y: 64, z: -4 }, dimensionId: 'minecraft:overworld' });
});
