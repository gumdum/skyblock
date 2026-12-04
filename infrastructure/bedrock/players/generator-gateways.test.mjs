import test from 'node:test';
import assert from 'node:assert/strict';

import { createCarried } from './generator-gateways.js';

function playerWith(stacks) {
  const items = stacks.map(([typeId, amount]) => (typeId ? { typeId, amount } : undefined));
  const player = {
    id: 'p',
    getComponent: () => ({ container: { size: items.length, getItem: slot => (items[slot] ? { ...items[slot] } : undefined), setItem: (slot, item) => { items[slot] = item; } } }),
  };
  return { items, world: { getPlayers: () => [player] } };
}

test('takes exactly the cost across several stacks', () => {
  const { items, world } = playerWith([['minecraft:cobblestone', 64], ['minecraft:dirt', 5], ['minecraft:cobblestone', 64], ['minecraft:cobblestone', 30]]);
  createCarried({ world }).take('p', [{ item: 'minecraft:cobblestone', count: 100 }]);
  assert.deepEqual(items.map(item => item && `${item.typeId}x${item.amount}`), [undefined, 'minecraft:dirtx5', 'minecraft:cobblestonex28', 'minecraft:cobblestonex30']);
});

test('takes nothing when anything is short', () => {
  const { items, world } = playerWith([['minecraft:cobblestone', 64], ['minecraft:coal', 3]]);
  const carried = createCarried({ world });
  assert.throws(() => carried.take('p', [{ item: 'minecraft:cobblestone', count: 10 }, { item: 'minecraft:coal', count: 4 }]), /no longer have enough coal/);
  assert.deepEqual(items.map(item => item.amount), [64, 3]);
  assert.throws(() => carried.take('gone', []), /no longer online/);
});
