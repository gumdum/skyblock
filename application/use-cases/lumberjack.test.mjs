import test from 'node:test';
import assert from 'node:assert/strict';

import { createLumberjack, FellOutcome } from './lumberjack/fell-tree.js';
import { FellingRefusal } from '../../domain/lumberjack/tree-felling.js';
import { slotCenter } from '../../domain/island-grid/archipelago-slots.js';

const M = id => `minecraft:${id}`;
const OVERWORLD = M('overworld');
const key = ({ x, y, z }) => `${x}|${y}|${z}`;
const island = slotCenter(2);
const base = { x: island.x, y: 70, z: island.z };
const at = (dx, dy, dz) => ({ x: base.x + dx, y: base.y + dy, z: base.z + dz });

function setup({ axe = { damage: 0, max: 250, unbreaking: 0 }, height = 6, leaves = true } = {}) {
  const blocks = new Map();
  for (let dy = 1; dy < height; dy += 1) {
    blocks.set(key(at(0, dy, 0)), { typeId: M('oak_log'), states: {} });
  }
  if (leaves) {
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      blocks.set(key(at(dx, height - 1, dz)), { typeId: M('oak_leaves'), states: { persistent_bit: false } });
    }
  }
  const state = { felled: [], worn: [], axe };
  const lumberjack = createLumberjack({
    forest: { blockAt: (dimensionId, position) => blocks.get(key(position)) ?? null },
    woodcutter: {
      fell: (dimensionId, positions) => {
        state.felled.push(...positions);
        positions.forEach(position => blocks.delete(key(position)));
        return positions.length;
      },
    },
    axes: { held: () => state.axe, wear: (playerId, damage) => state.worn.push({ playerId, damage }) },
    random: { next: () => 0 },
  });
  const chop = (extra = {}) => lumberjack.chopped({
    playerId: 'p1', dimensionId: OVERWORLD, position: at(0, 0, 0), brokenTypeId: M('oak_log'), toolTypeId: M('iron_axe'), sneaking: false, ...extra,
  });
  return { lumberjack, state, chop, blocks };
}

test('an axe chop fells the rest of the tree and wears the axe a point a log', () => {
  const { state, chop, lumberjack } = setup();
  const result = chop();
  assert.deepEqual(result, { outcome: FellOutcome.FELLED, felled: 5, damage: 5 });
  assert.equal(state.felled.length, 5);
  assert.deepEqual(state.worn, [{ playerId: 'p1', damage: 5 }]);
  assert.deepEqual(lumberjack.describe(), { chops: 1, trees: 1, logs: 5, worn: 0 });
});

test('a nearly worn axe fells only what it can and keeps one use', () => {
  const { state, chop } = setup({ axe: { damage: 247, max: 250, unbreaking: 0 } });
  const result = chop();
  assert.equal(result.outcome, FellOutcome.WORN);
  assert.equal(result.felled, 2);
  assert.deepEqual(state.felled.map(position => position.y), [base.y + 1, base.y + 2], 'nearest the chop first');
  assert.deepEqual(state.worn, [{ playerId: 'p1', damage: 2 }]);
});

test('Creative axes never wear', () => {
  const { state, chop } = setup({ axe: { damage: 0, max: null, unbreaking: 0 } });
  assert.deepEqual(chop(), { outcome: FellOutcome.FELLED, felled: 5, damage: 0 });
  assert.deepEqual(state.worn, []);
});

test('crouching, other tools, bare logs, and a broken axe fell nothing', () => {
  const crouching = setup();
  assert.equal(crouching.chop({ sneaking: true }).outcome, FellingRefusal.CROUCHING);
  assert.equal(crouching.chop({ toolTypeId: M('iron_pickaxe') }).outcome, FellingRefusal.NOT_AN_AXE);
  assert.deepEqual(crouching.state.felled, []);

  const bare = setup({ leaves: false });
  assert.equal(bare.chop().outcome, FellOutcome.NOT_A_TREE);
  assert.deepEqual(bare.state.felled, []);

  const broken = setup({ axe: null });
  assert.equal(broken.chop().outcome, FellOutcome.NO_AXE, 'the chop broke the axe');
  assert.deepEqual(broken.state.felled, []);
  assert.deepEqual(broken.state.worn, []);
});

test('the ports are checked at start', () => {
  assert.throws(() => createLumberjack({ forest: {}, woodcutter: { fell() {} }, axes: { held() {}, wear() {} }, random: { next() {} } }), /forest is missing blockAt/);
});
