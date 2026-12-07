import test from 'node:test';
import assert from 'node:assert/strict';

import { createGenerators } from './generators/generators.js';
import { slotCenter } from '../../domain/island-grid/archipelago-slots.js';

const M = id => `minecraft:${id}`;
const memory = keyOf => {
  const map = new Map();
  return { get: key => map.get(key) ?? null, save: value => map.set(keyOf(value), value) };
};

function setup() {
  const state = { carried: {}, taken: [], roll: 0.99, reports: [] };
  const generators = createGenerators({
    generatorRecords: memory(record => record.playerId),
    playerFacts: memory(fact => fact.playerId),
    claims: memory(fact => fact.slot),
    carried: {
      counts: (playerId, ids) => Object.fromEntries(ids.map(id => [id, state.carried[id] ?? 0])),
      take: (playerId, items) => {
        state.taken.push(...items);
        for (const { item, count } of items) {
          state.carried[item] -= count;
        }
      },
    },
    random: { next: () => state.roll },
    reporter: { report: event => state.reports.push(event) },
  });
  generators.recordIsland({ slot: 4, ownerId: 'p', ownerName: 'Pat', retired: false });
  generators.recordIsland({ slot: 7, ownerId: 'old', ownerName: 'Old', retired: true });
  generators.recordPlayer({ playerId: 'p', name: 'Pat', active: true, mode: 'survival', slot: 4, run: 1 });
  return { generators, state };
}

const onSlot = slot => ({ ...slotCenter(slot), y: 64 });
const spot = (slot, extra = {}) => ({
  brokenTypeId: M('cobblestone'), neighbourTypes: [M('lava'), M('flowing_water')], position: onSlot(slot), dimensionId: 'minecraft:overworld', ...extra,
});

test('generators on a live archipelago are watched; the lobby, retired islands, and other dimensions are not', () => {
  const { generators } = setup();
  assert.equal(generators.shouldWatch(spot(4)), true);
  assert.equal(generators.shouldWatch(spot(7)), false, 'retired');
  assert.equal(generators.shouldWatch(spot(12)), false, 'nobody owns it');
  assert.equal(generators.shouldWatch(spot(4, { position: { x: 3, y: 64, z: 3 } })), false, 'lobby');
  assert.equal(generators.shouldWatch(spot(4, { dimensionId: 'minecraft:nether' })), false);
  assert.equal(generators.shouldWatch(spot(4, { neighbourTypes: [M('lava')] })), false, 'no water');
});

test('a formed block uses the owner\'s tier, whoever mined it', () => {
  const { generators, state } = setup();
  const where = { position: onSlot(4), dimensionId: 'minecraft:overworld' };
  state.roll = 0.99;
  assert.equal(generators.formed(where), M('iron_ore'), 'tier 1 tops out at iron');
  state.roll = 0.1;
  assert.equal(generators.formed(where), null, 'mostly it stays cobblestone');
  assert.equal(generators.formed({ ...where, position: onSlot(7) }), null, 'retired islands stay vanilla');
});

test('upgrading takes exactly the cost, needs it all, and reports the new tier', () => {
  const { generators, state } = setup();
  state.carried = { [M('cobblestone')]: 300, [M('coal')]: 40, [M('iron_ingot')]: 10 };
  assert.equal(generators.overview('p').progress.ready, false);
  assert.throws(() => generators.upgrade('p'), /6 more iron ingot/);
  assert.deepEqual(state.taken, [], 'nothing is taken when short');
  state.carried[M('iron_ingot')] = 16;
  assert.equal(generators.upgrade('p').name, 'Copper');
  assert.deepEqual(state.carried, { [M('cobblestone')]: 44, [M('coal')]: 8, [M('iron_ingot')]: 0 });
  assert.deepEqual(state.reports, [{ event: 'generator_tier', name: 'Pat', mode: 'survival', tier: 2, tierName: 'Copper' }]);
  assert.equal(generators.overview('p').tier.tier, 2);
  state.roll = 0.999;
  assert.equal(generators.formed({ position: onSlot(4), dimensionId: 'minecraft:overworld' }), M('copper_ore'));
});

test('a Hardcore restart goes back to tier 1, and only players with an island can upgrade', () => {
  const { generators, state } = setup();
  state.carried = { [M('cobblestone')]: 256, [M('coal')]: 32, [M('iron_ingot')]: 16 };
  generators.upgrade('p');
  generators.recordIsland({ slot: 4, ownerId: 'p', ownerName: 'Pat', retired: true });
  generators.recordPlayer({ playerId: 'p', name: 'Pat', active: true, mode: 'hardcore', slot: 11, run: 2 });
  generators.recordIsland({ slot: 11, ownerId: 'p', ownerName: 'Pat', retired: false });
  assert.equal(generators.overview('p').tier.tier, 1);
  generators.recordPlayer({ playerId: 'q', name: 'Quinn', active: false, mode: null, slot: null, run: null });
  assert.throws(() => generators.upgrade('q'), /Start your island first/);
});

test('the operator view shows each saved tier, the island its owner holds, and the tier used there', () => {
  const all = keyOf => {
    const map = new Map();
    return { get: key => map.get(key) ?? null, save: value => map.set(keyOf(value), value), all: () => [...map.values()] };
  };
  const state = { carried: { [M('cobblestone')]: 256, [M('coal')]: 32, [M('iron_ingot')]: 16 } };
  const generators = createGenerators({
    generatorRecords: all(record => record.playerId),
    playerFacts: all(fact => fact.playerId),
    claims: all(fact => fact.slot),
    carried: { counts: (playerId, ids) => Object.fromEntries(ids.map(id => [id, state.carried[id] ?? 0])), take: () => {} },
    random: { next: () => 0 },
    reporter: { report: () => {} },
  });
  generators.recordIsland({ slot: 4, ownerId: 'p', ownerName: 'Pat', retired: false });
  generators.recordPlayer({ playerId: 'p', name: 'Pat', active: true, mode: 'survival', slot: 4, run: 1 });
  generators.upgrade('p');
  const view = generators.describe();
  assert.equal(view.liveClaims, 1);
  assert.deepEqual(view.owners, [{ playerId: 'p', name: 'Pat', tier: 2, run: 1, slot: 4, factRun: 1, factSlot: 4, ownedSlots: [4], appliedTiers: [2] }]);
});

test('generators in an expedition copy roll at the miner\'s tier; nobody without an island gets ore', async () => {
  const { instanceCentre } = await import('../../domain/expeditions/instance-pool.js');
  const { generators, state } = setup();
  const inCopy = { ...spot(4), position: { ...instanceCentre(3), y: 40 } };
  assert.equal(generators.shouldWatch(inCopy), false, 'nobody named as the miner');
  assert.equal(generators.shouldWatch({ ...inCopy, minerId: 'p' }), true);
  assert.equal(generators.shouldWatch({ ...inCopy, minerId: 'stranger' }), false, 'no island, no generator');
  assert.equal(generators.shouldWatch({ ...inCopy, minerId: 'p', dimensionId: 'minecraft:nether' }), false);

  const where = { position: inCopy.position, dimensionId: 'minecraft:overworld' };
  state.roll = 0.99;
  assert.equal(generators.formed({ ...where, minerId: 'p' }), M('iron_ore'), 'tier 1 tops out at iron');
  assert.equal(generators.formed({ ...where, minerId: 'stranger' }), null);
  assert.equal(generators.formed(where), null);

  state.carried = { [M('cobblestone')]: 256, [M('coal')]: 32, [M('iron_ingot')]: 16 };
  generators.upgrade('p');
  state.roll = 0.999;
  assert.equal(generators.formed({ ...where, minerId: 'p' }), M('copper_ore'), 'the miner\'s upgrade goes with them');
});
