import test from 'node:test';
import assert from 'node:assert/strict';

import { WriteResult } from '../../application/ports/ports.js';
import { createExpeditionWriter } from './expedition-writer.js';

// A dimension with one chest minecart kind: `fills` says whether the loot command fills it.
function fakeWorld({ fills }) {
  const commands = [];
  const blocks = [];
  const carts = [];
  const dimension = {
    isChunkLoaded: () => true,
    spawnEntity(type, at) {
      const slots = { size: 27, emptySlotsCount: 27 };
      const cart = {
        type, at, tags: [], removed: false,
        addTag: tag => cart.tags.push(tag),
        runCommand(command) {
          commands.push(command);
          if (fills) {
            slots.emptySlotsCount = 20;
          }
        },
        getComponent: id => (id === 'minecraft:inventory' ? { container: slots } : undefined),
        remove() { cart.removed = true; },
      };
      carts.push(cart);
      return cart;
    },
    setBlockPermutation: (at, permutation) => blocks.push({ at, block: permutation.id }),
    runCommand: command => commands.push(command),
  };
  const warnings = [];
  const writer = createExpeditionWriter({
    dimension,
    BlockVolume: class {},
    BlockPermutation: { resolve: id => ({ id }) },
    ItemStack: class {},
    structureManager: {},
    log: { warn: text => warnings.push(text) },
  });
  return { writer, commands, blocks, carts, warnings };
}

const step = { op: 'cart', at: { x: 10, y: 41, z: -5 }, table: 'chests/abandoned_mineshaft' };

test('a chest minecart is filled from its loot table', () => {
  const { writer, commands, blocks, carts, warnings } = fakeWorld({ fills: true });
  assert.equal(writer.apply(step), WriteResult.OK);
  assert.equal(carts.length, 1);
  assert.equal(carts[0].type, 'minecraft:chest_minecart');
  assert.deepEqual(carts[0].at, { x: 10.5, y: 41, z: -4.5 }, 'in the middle of its rail');
  assert.equal(carts[0].removed, false);
  assert.ok(carts[0].tags.length > 0, 'tagged as the expedition\'s own');
  assert.deepEqual(commands, ['loot replace entity @s slot.container 0 loot "chests/abandoned_mineshaft"']);
  assert.deepEqual(blocks, []);
  assert.deepEqual(warnings, []);
});

test('a cart Bedrock will not fill becomes a chest, so the loot is never lost', () => {
  const { writer, commands, blocks, carts, warnings } = fakeWorld({ fills: false });
  assert.equal(writer.apply(step), WriteResult.OK);
  assert.equal(carts[0].removed, true);
  assert.deepEqual(blocks, [{ at: step.at, block: 'minecraft:chest' }]);
  assert.equal(commands.at(-1), 'loot insert 10 41 -5 loot "chests/abandoned_mineshaft"');
  assert.equal(warnings.length, 1);
  writer.apply(step);
  assert.equal(warnings.length, 1, 'warned once');
});
