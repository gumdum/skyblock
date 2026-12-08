import test from 'node:test';
import assert from 'node:assert/strict';

import { createBlockWriter } from './block-writer.js';

function fakeWorld() {
  const calls = [];
  const dimension = {
    isChunkLoaded: () => true,
    setBlockType: (at, block) => calls.push(['type', at, block]),
    setBlockPermutation: (at, permutation) => calls.push(['permutation', at, permutation]),
  };
  const BlockPermutation = { resolve: (block, states) => ({ block, states }) };
  return { calls, dimension, BlockPermutation };
}

test('a block step with states goes in as that permutation; without states as the plain block', () => {
  const { calls, dimension, BlockPermutation } = fakeWorld();
  const writer = createBlockWriter({ dimension, BlockVolume: class {}, BlockPermutation });
  const at = { x: 1, y: 64, z: 2 };
  writer.apply({ op: 'block', at, block: 'minecraft:sulfur_spike', states: { hanging: false } });
  writer.apply({ op: 'block', at, block: 'minecraft:sulfur' });
  assert.deepEqual(calls, [
    ['permutation', at, { block: 'minecraft:sulfur_spike', states: { hanging: false } }],
    ['type', at, 'minecraft:sulfur'],
  ]);
});

test('without BlockPermutation a block step with states falls back to the plain block', () => {
  const { calls, dimension } = fakeWorld();
  const writer = createBlockWriter({ dimension, BlockVolume: class {} });
  writer.apply({ op: 'block', at: { x: 0, y: 0, z: 0 }, block: 'minecraft:cinnabar_wall', states: { wall_post_bit: true } });
  assert.deepEqual(calls, [['type', { x: 0, y: 0, z: 0 }, 'minecraft:cinnabar_wall']]);
});
