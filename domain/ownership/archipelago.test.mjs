import test from 'node:test';
import assert from 'node:assert/strict';

import { biomeIslandIds, builtCount, createArchipelago, isComplete, isHomeBuilt, IslandStatus, markBuilt, nextIslandToBuild, normalizeArchipelago, recordProgress, retire } from './archipelago.js';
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
  assert.equal(made.layout, 3);
  assert.equal(biomeIslandIds(made).length, 23);
  assert.ok(biomeIslandIds(made).includes('sulfur_caves'));
  assert.ok(biomeIslandIds(made).includes('ice_caves'));
  assert.deepEqual(normalizeArchipelago(JSON.parse(JSON.stringify(made))), made);
  const { layout, ...older } = made;
  assert.equal(layout, 3);
  assert.equal(normalizeArchipelago(older).layout, 1);
  assert.equal(normalizeArchipelago({ ...older, layout: 2 }).layout, 2, 'a layout 2 run stays layout 2');
});
