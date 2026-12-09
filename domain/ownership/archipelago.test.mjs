import test from 'node:test';
import assert from 'node:assert/strict';

import { biomeIslandIds, builtCount, createArchipelago, isComplete, isHomeBuilt, islandsToAdd, IslandStatus, markBuilt, nextIslandToBuild, normalizeArchipelago, recordProgress, retire, upgradeArchipelago } from './archipelago.js';
import { layoutArchipelago } from '../islands/archipelago-layout.js';
import { allocateSlot, slotCenter, spiralCoordinate, SLOT_SPACING } from '../island-grid/archipelago-slots.js';
import { resolveDeath } from '../island-reset/retire-and-restart.js';
import { newProfile, startRun } from '../players/player-profile.js';
import { PlayMode, DeathOutcome } from '../players/play-mode.js';

test('spiral slots are unique, adjacent, and never the lobby', () => {
  const seen = new Set();
  for (let index = 0; index < 500; index += 1) {
    const { x, z } = spiralCoordinate(index);
    const id = `${x},${z}`;
    assert.ok(!seen.has(id), `duplicate ${id} at ${index}`);
    seen.add(id);
    if (index > 0) {
      const previous = spiralCoordinate(index - 1);
      assert.equal(Math.abs(previous.x - x) + Math.abs(previous.z - z), 1, `step ${index} jumps`);
    }
  }
  assert.deepEqual(spiralCoordinate(0), { x: 0, z: 0 });
  assert.throws(() => slotCenter(0), { code: 'lobby_slot' });
  assert.deepEqual(slotCenter(1), { x: SLOT_SPACING, y: 64, z: 0 });
  assert.deepEqual(allocateSlot(undefined), { slot: 1, nextSlot: 2 });
  assert.deepEqual(allocateSlot(7), { slot: 7, nextSlot: 8 });
});

test('islands build home first, resume in progress, and finish', () => {
  let archipelago = createArchipelago({ slot: 2, ownerId: 'p', ownerName: 'Pat', seed: 77, createdDay: 3 });
  assert.equal(nextIslandToBuild(archipelago).id, 'home');
  archipelago = recordProgress(archipelago, 'home', 40);
  assert.equal(nextIslandToBuild(archipelago).id, 'home');
  assert.equal(nextIslandToBuild(archipelago).progress, 40);
  archipelago = markBuilt(archipelago, 'home');
  assert.equal(isHomeBuilt(archipelago), true);
  assert.notEqual(nextIslandToBuild(archipelago).id, 'home');
  for (const island of archipelago.islands) {
    archipelago = markBuilt(archipelago, island.id);
  }
  assert.equal(isComplete(archipelago), true);
  assert.equal(builtCount(archipelago), archipelago.islands.length);
  assert.equal(nextIslandToBuild(archipelago), null);
  assert.deepEqual(normalizeArchipelago(JSON.parse(JSON.stringify(archipelago))), archipelago);
});

test('retired archipelagos are never built further', () => {
  const archipelago = retire(createArchipelago({ slot: 5, ownerId: 'p', seed: 1 }));
  assert.equal(archipelago.retired, true);
  assert.equal(nextIslandToBuild(archipelago), null);
  assert.equal(archipelago.islands[0].status, IslandStatus.PENDING);
});

test('a hardcore death retires the matching archipelago; a survival death leaves it', () => {
  const archipelago = createArchipelago({ slot: 4, ownerId: 'p', seed: 9 });
  const survival = startRun(newProfile({ playerId: 'p' }), { slot: 4, mode: PlayMode.SURVIVAL, day: 1 });
  const kept = resolveDeath(survival, archipelago);
  assert.equal(kept.outcome, DeathOutcome.RESPAWN_HOME);
  assert.equal(kept.archipelago.retired, false);

  const hardcore = startRun(newProfile({ playerId: 'p' }), { slot: 4, mode: PlayMode.HARDCORE, day: 1 });
  const ended = resolveDeath(hardcore, archipelago);
  assert.equal(ended.outcome, DeathOutcome.RETIRE_AND_RESTART);
  assert.equal(ended.archipelago.retired, true);
});

test('new archipelagos keep their layout version; older ones without one are layout 1', () => {
  const made = createArchipelago({ slot: 3, ownerId: 'p', ownerName: 'P', seed: 99, createdDay: 1 });
  assert.equal(made.layout, 4);
  assert.equal(biomeIslandIds(made).length, 25);
  for (const id of ['sulfur_caves', 'ice_caves', 'dappled_forest', 'pale_garden']) {
    assert.ok(biomeIslandIds(made).includes(id), id);
  }
  assert.deepEqual(normalizeArchipelago(JSON.parse(JSON.stringify(made))), made);
  const { layout, ...older } = made;
  assert.equal(layout, 4);
  assert.equal(normalizeArchipelago(older).layout, 1);
  assert.equal(normalizeArchipelago({ ...older, layout: 2 }).layout, 2, 'a layout 2 run stays layout 2');
});

// A run as it was saved when it began on an older layout, every island built.
function olderRun(layout, seed = 31337) {
  const islands = layoutArchipelago(seed, layout).map(island => ({ id: island.id, status: IslandStatus.BUILT, progress: 0 }));
  return normalizeArchipelago({ slot: 7, ownerId: 'p', ownerName: 'P', seed, layout, createdDay: 1, retired: false, islands });
}

test('an older run gets every island it lacks, pending, without touching the ones it has', () => {
  const expected = { 1: ['sulfur_caves', 'ice_caves', 'dappled_forest', 'pale_garden'], 2: ['ice_caves', 'dappled_forest', 'pale_garden'], 3: ['dappled_forest', 'pale_garden'] };
  for (const layout of [1, 2, 3]) {
    const before = olderRun(layout);
    assert.deepEqual([...islandsToAdd(before)].sort(), [...expected[layout]].sort(), `layout ${layout}`);
    const after = upgradeArchipelago(before);
    assert.equal(after.layout, 4);
    assert.deepEqual(after.islands.slice(0, before.islands.length), before.islands, 'the islands it had stay as they were');
    const added = after.islands.slice(before.islands.length);
    assert.deepEqual(added.map(island => island.id).sort(), [...expected[layout]].sort());
    assert.ok(added.every(island => island.status === IslandStatus.PENDING && island.progress === 0));
    assert.deepEqual(new Set(biomeIslandIds(after)), new Set(biomeIslandIds(createArchipelago({ slot: 8, ownerId: 'q', seed: 31337 }))), 'the same islands as a new run on the same seed');
    assert.equal(isComplete(before), true);
    assert.equal(isComplete(after), false);
    assert.equal(nextIslandToBuild(after).id, added[0].id, 'building starts again with the new islands');
    assert.deepEqual(normalizeArchipelago(JSON.parse(JSON.stringify(after))), after);
  }
});

test('an upgrade leaves alone a retired run and one already on the newest layout', () => {
  const ended = retire(olderRun(2), 1);
  assert.equal(upgradeArchipelago(ended), ended);
  assert.deepEqual(islandsToAdd(ended), []);
  const current = createArchipelago({ slot: 9, ownerId: 'r', seed: 5 });
  assert.equal(upgradeArchipelago(current), current);
  assert.deepEqual(islandsToAdd(current), []);
});
