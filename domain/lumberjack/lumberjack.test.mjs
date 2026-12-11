import test from 'node:test';
import assert from 'node:assert/strict';

import { TREE_LEAVES, isAxe, isNaturalLeafOf, isTreeLog } from './wood-kinds.js';
import { FELLING_LIMITS, FellingRefusal, findTree, mayFell } from './tree-felling.js';
import { durabilityBudget, payForLogs, useSpendsDurability } from './axe-wear.js';
import { TREE_KINDS, treeBlocks } from '../islands/tree-shapes.js';
import { createRandom } from '../shared/value-objects/seeded-random.js';
import { SLOT_SPACING, slotAt, slotCenter } from '../island-grid/archipelago-slots.js';

const M = id => `minecraft:${id}`;
const OVERWORLD = M('overworld');
const key = ({ x, y, z }) => `${x}|${y}|${z}`;

// A little world: position key -> { typeId, states }.
function worldOf(entries = []) {
  const map = new Map();
  const put = (position, typeId, states = {}) => map.set(key(position), { typeId, states });
  for (const [position, typeId, states] of entries) {
    put(position, typeId, states);
  }
  return { map, put, blockAt: position => map.get(key(position)) ?? null, remove: position => map.delete(key(position)) };
}

const island = slotCenter(3);
const base = { x: island.x, y: 70, z: island.z };
const at = (dx, dy, dz, from = base) => ({ x: from.x + dx, y: from.y + dy, z: from.z + dz });
const sorted = positions => positions.map(key).sort();

// A plain oak: a trunk of `height` logs with a leaf cap round its top.
function oak(world, from = base, height = 5) {
  for (let dy = 0; dy < height; dy += 1) {
    world.put(at(0, dy, 0, from), M('oak_log'));
  }
  for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    world.put(at(dx, height - 1, dz, from), M('oak_leaves'), { persistent_bit: false });
  }
  world.put(at(0, height, 0, from), M('oak_leaves'), { persistent_bit: false });
}

function chop(world, origin, logTypeId = M('oak_log'), dimensionId = OVERWORLD) {
  world.remove(origin);
  return findTree({ origin, logTypeId, dimensionId, blockAt: world.blockAt });
}

test('axes, tree logs, and natural leaves', () => {
  for (const tier of ['wooden', 'stone', 'iron', 'golden', 'diamond', 'netherite']) {
    assert.equal(isAxe(M(`${tier}_axe`)), true, tier);
  }
  for (const other of [M('diamond_pickaxe'), M('iron_shovel'), M('stick'), undefined, null, '']) {
    assert.equal(isAxe(other), false, String(other));
  }
  assert.equal(isTreeLog(M('oak_log')), true);
  assert.equal(isTreeLog(M('poplar_log')), true, 'the Dappled Forest\'s poplars');
  for (const never of [M('stripped_oak_log'), M('oak_wood'), M('crimson_stem'), M('oak_planks'), M('mushroom_stem')]) {
    assert.equal(isTreeLog(never), false, never);
  }
  assert.equal(isNaturalLeafOf(M('oak_log'), { typeId: M('oak_leaves'), states: { persistent_bit: false } }), true);
  assert.equal(isNaturalLeafOf(M('oak_log'), { typeId: M('azalea_leaves_flowered'), states: {} }), true, 'azaleas grow on oak logs');
  assert.equal(isNaturalLeafOf(M('oak_log'), { typeId: M('oak_leaves'), states: { persistent_bit: true } }), false, 'a player placed it');
  assert.equal(isNaturalLeafOf(M('oak_log'), { typeId: M('spruce_leaves'), states: {} }), false, 'another wood\'s leaves');
  assert.equal(isNaturalLeafOf(M('oak_log'), null), false);
  assert.ok(Object.values(TREE_LEAVES).every(leaves => leaves.every(id => id.endsWith('_leaves') || id.endsWith('_leaves_flowered'))));
});

test('only an axe chop that is not crouching, and never in the lobby square', () => {
  const chopAt = { brokenTypeId: M('oak_log'), toolTypeId: M('iron_axe'), sneaking: false, position: base, dimensionId: OVERWORLD };
  assert.deepEqual(mayFell(chopAt), { allowed: true, reason: null });
  assert.equal(mayFell({ ...chopAt, brokenTypeId: M('stripped_oak_log') }).reason, FellingRefusal.NOT_A_LOG);
  assert.equal(mayFell({ ...chopAt, toolTypeId: M('iron_pickaxe') }).reason, FellingRefusal.NOT_AN_AXE);
  assert.equal(mayFell({ ...chopAt, toolTypeId: undefined }).reason, FellingRefusal.NOT_AN_AXE, 'bare hands');
  assert.equal(mayFell({ ...chopAt, sneaking: true }).reason, FellingRefusal.CROUCHING);
  assert.equal(mayFell({ ...chopAt, position: { x: 10, y: 64, z: 30 } }).reason, FellingRefusal.LOBBY, 'the Trading Hall and Expedition Island');
  assert.equal(mayFell({ ...chopAt, position: { x: 10, y: 64, z: 30 }, dimensionId: M('nether') }).allowed, true, 'the Nether is open');
  assert.equal(mayFell({ ...chopAt, position: { x: 0, y: 70, z: -200000 } }).allowed, true, 'expedition copies');
});

test('every island tree with leaves comes down whole from its bottom log', () => {
  const kinds = TREE_KINDS.filter(kind => !kind.includes('mushroom') && kind !== 'fallen_poplar');
  for (const kind of kinds) {
    for (let seed = 1; seed <= 25; seed += 1) {
      const world = worldOf();
      const blocks = treeBlocks(kind, createRandom(seed), { heart: kind === 'pale_oak' && seed % 2 === 0 });
      for (const block of blocks) {
        world.put(at(block.dx, block.dy, block.dz), block.block, block.states ?? {});
      }
      const logs = blocks.filter(block => isTreeLog(block.block));
      const logType = logs[0].block;
      const bottom = logs.reduce((low, block) => (block.dy < low.dy ? block : low));
      const origin = at(bottom.dx, bottom.dy, bottom.dz);
      const tree = chop(world, origin, logType);
      assert.equal(tree.isTree, true, `${kind} ${seed}`);
      const expected = logs.filter(block => block !== bottom && block.dy >= bottom.dy).map(block => at(block.dx, block.dy, block.dz));
      assert.deepEqual(sorted(tree.logs), sorted(expected), `${kind} ${seed}`);
    }
  }
});

test('a fallen poplar, a log house, and a house dressed with placed leaves are not trees', () => {
  const fallen = worldOf();
  for (const block of treeBlocks('fallen_poplar', createRandom(4))) {
    fallen.put(at(block.dx, block.dy, block.dz), block.block);
  }
  assert.equal(chop(fallen, at(0, 1, 0), M('poplar_log')).isTree, false);

  const house = worldOf();
  for (let dy = 0; dy < 4; dy += 1) {
    for (let dx = 0; dx < 5; dx += 1) {
      for (let dz = 0; dz < 5; dz += 1) {
        if (dx === 0 || dz === 0 || dx === 4 || dz === 4) {
          house.put(at(dx, dy, dz), M('oak_log'));
        }
      }
    }
  }
  assert.equal(chop(house, at(0, 0, 0)).isTree, false);
  for (let dx = 0; dx < 5; dx += 1) {
    house.put(at(dx, 4, 2), M('oak_leaves'), { persistent_bit: true });
  }
  const dressed = chop(house, at(4, 0, 0));
  assert.equal(dressed.isTree, false);
  assert.equal(dressed.leaves, 0, 'placed leaves never count');
});

test('an oak never takes the spruce house beside it, nor the trunk under the chop', () => {
  const world = worldOf();
  oak(world, base, 6);
  for (let dy = 0; dy < 6; dy += 1) {
    world.put(at(1, dy, 0), M('spruce_log'));
  }
  const tree = chop(world, at(0, 2, 0));
  assert.equal(tree.isTree, true);
  assert.deepEqual(sorted(tree.logs), sorted([at(0, 3, 0), at(0, 4, 0), at(0, 5, 0)]));
});

test('the reach, the height, and the 128-log cap', () => {
  const world = worldOf();
  oak(world, base, 6);
  // A branch running out sideways at the top: 8 blocks out is taken, the 9th is not.
  for (let dx = 1; dx <= 9; dx += 1) {
    world.put(at(dx, 6, 0), M('oak_log'));
  }
  const tree = chop(world, base);
  assert.ok(tree.logs.some(position => position.x === base.x + FELLING_LIMITS.reach));
  assert.ok(!tree.logs.some(position => position.x === base.x + FELLING_LIMITS.reach + 1));

  const tall = worldOf();
  oak(tall, base, 60);
  const capped = chop(tall, base);
  assert.equal(capped.logs.length, FELLING_LIMITS.height, 'no higher than 40 above the chop');

  const giant = worldOf();
  for (let dy = 0; dy < 40; dy += 1) {
    for (const [dx, dz] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
      giant.put(at(dx, dy, dz), M('jungle_log'));
    }
  }
  giant.put(at(2, 39, 0), M('jungle_leaves'));
  giant.put(at(2, 39, 1), M('jungle_leaves'));
  giant.put(at(-1, 39, 0), M('jungle_leaves'));
  const most = chop(giant, base, M('jungle_log'));
  assert.equal(most.isTree, true);
  assert.equal(most.logs.length, FELLING_LIMITS.maxLogs);
  assert.equal(most.capped, true);
  assert.ok(most.logs.every(position => position.y <= base.y + 33), 'the nearest logs first');
});

test('a tree on the edge of a claim square stops at the edge', () => {
  // x = 511 and x = 512 lie in neighbouring squares.
  const edge = { x: SLOT_SPACING / 2 - 1, y: 70, z: 3 * SLOT_SPACING };
  assert.notEqual(slotAt(edge), slotAt({ ...edge, x: edge.x + 1 }));
  const world = worldOf();
  oak(world, edge, 5);
  for (let dx = 1; dx <= 3; dx += 1) {
    world.put(at(dx, 4, 0, edge), M('oak_log'));
  }
  const tree = chop(world, edge);
  assert.equal(tree.isTree, true);
  assert.ok(tree.logs.every(position => position.x <= edge.x), 'nothing over the border');

  // The Nether has no squares.
  const nether = worldOf();
  oak(nether, edge, 5);
  for (let dx = 1; dx <= 3; dx += 1) {
    nether.put(at(dx, 4, 0, edge), M('oak_log'));
  }
  assert.ok(chop(nether, edge, M('oak_log'), M('nether')).logs.some(position => position.x > edge.x));
});

test('axe wear: a point a log, Unbreaking spends 1 in N + 1, and never past one use left', () => {
  assert.equal(useSpendsDurability(0, 0.99), true);
  assert.equal(useSpendsDurability(3, 0.2), true);
  assert.equal(useSpendsDurability(3, 0.3), false);
  const always = { next: () => 0 };
  assert.deepEqual(payForLogs({ logs: 27, budget: 249, random: always }), { felled: 27, damage: 27 });
  assert.deepEqual(payForLogs({ logs: 27, budget: 10, random: always }), { felled: 10, damage: 10 }, 'a worn axe fells only what it can');
  assert.deepEqual(payForLogs({ logs: 27, budget: Infinity, random: always }), { felled: 27, damage: 0 }, 'Creative');
  // Unbreaking III: rolls 0.1, 0.5, 0.9, 0.6 -> only the first of each four spends.
  const rolls = [0.1, 0.5, 0.9, 0.6];
  let index = 0;
  const cycling = { next: () => rolls[index++ % rolls.length] };
  assert.deepEqual(payForLogs({ logs: 28, budget: 100, unbreaking: 3, random: cycling }), { felled: 28, damage: 7 });

  assert.equal(durabilityBudget({ damage: 10, max: 250 }), 239);
  assert.equal(durabilityBudget({ damage: 249, max: 250 }), 0);
  assert.equal(durabilityBudget({ damage: 300, max: 250 }), 0);
  assert.equal(durabilityBudget({ damage: 0, max: null }), Infinity);
});
