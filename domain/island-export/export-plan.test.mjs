import test from 'node:test';
import assert from 'node:assert/strict';

import { exportPlan, copiesForExport, squareChunks, netherChunks, Dimension, COPY_GAP_CHUNKS } from './export-plan.js';
import { slotCenter } from '../island-grid/archipelago-slots.js';

const copy = (index, expeditionId, extra = {}) => ({ index, expeditionId, ownerId: 'o', life: 0, state: 'open', extraBounds: null, ...extra });

test('the square is 64 by 64 chunks centred on the slot, and its Nether patch is an eighth of it plus a margin', () => {
  const square = squareChunks(1);
  const centre = slotCenter(1);
  assert.equal(square.x1 - square.x0 + 1, 64);
  assert.equal(square.z1 - square.z0 + 1, 64);
  assert.ok(square.x0 * 16 <= centre.x && centre.x <= square.x1 * 16 + 15);
  const nether = netherChunks(1);
  assert.equal(nether.x1 - nether.x0 + 1, 10);
  assert.ok(nether.x0 * 16 <= centre.x / 8 && centre.x / 8 <= nether.x1 * 16 + 15);
});

test('only the owner\'s open copies from this life go, one per expedition', () => {
  const chosen = copiesForExport([
    copy(3, 'village'), copy(5, 'village'), copy(4, 'dungeon', { life: 1 }),
    copy(6, 'outpost', { ownerId: 'x' }), copy(7, 'mineshaft', { state: 'building' }), copy(2, 'shipwreck'),
  ], { ownerId: 'o', life: 0 });
  assert.deepEqual(chosen.map(c => c.index), [2, 5]);
});

test('copies move into rows north of the square, never overlapping it or each other', () => {
  const copies = Array.from({ length: 9 }, (_, i) => copy(i, `e${i}`));
  const plan = exportPlan({ slot: 7, spawn: { x: 1.5, y: 66, z: -3.2 }, copies });
  assert.deepEqual(plan.spawn, { x: 1, y: 66, z: -4 });
  assert.equal(plan.areas[0].dimension, Dimension.OVERWORLD);
  assert.equal(plan.areas[1].dimension, Dimension.NETHER);
  const square = squareChunks(7);
  const placed = plan.areas.slice(2).map(({ from, move }) => ({
    x0: from.x0 + move.dx, x1: from.x1 + move.dx, z0: from.z0 + move.dz, z1: from.z1 + move.dz,
  }));
  assert.equal(placed.length, 9);
  for (const [i, a] of placed.entries()) {
    assert.ok(a.z1 <= square.z0 - COPY_GAP_CHUNKS - 1, 'north of the square with a gap');
    for (const b of placed.slice(i + 1)) {
      const apart = a.x1 < b.x0 || b.x1 < a.x0 || a.z1 < b.z0 || b.z1 < a.z0;
      assert.ok(apart, 'copies never overlap');
    }
  }
});

test('a plan needs a player slot and a spawn', () => {
  assert.throws(() => exportPlan({ slot: 0, spawn: { x: 0, y: 0, z: 0 } }), /slot/);
  assert.throws(() => exportPlan({ slot: 1 }), /spawn/);
});

test('both modes are always offered, starting on the one the player plays', async () => {
  const { downloadModes, exportPlan: plan } = await import('./export-plan.js');
  assert.deepEqual(downloadModes('hardcore'), { offered: ['survival', 'hardcore'], chosen: 'hardcore' });
  assert.deepEqual(downloadModes('survival').chosen, 'survival');
  assert.equal(downloadModes(undefined).chosen, 'survival', 'no mode yet starts on Survival');
  const spawn = { x: 0, y: 64, z: 0 };
  assert.equal(plan({ slot: 3, spawn }).mode, 'survival');
  assert.equal(plan({ slot: 3, spawn, mode: 'hardcore' }).mode, 'hardcore');
  assert.throws(() => plan({ slot: 3, spawn, mode: 'creative' }), /Survival or Hardcore/);
});

test('a week of snapshots is offered, newest first, and older ones expire', async () => {
  const { snapshotsOffered, snapshotsExpired } = await import('./export-plan.js');
  const day = 24 * 60 * 60 * 1000;
  const now = 100 * day;
  const shots = [0.5, 1, 3, 7, 7.01, 9].map((age, i) => ({ id: `s${i}`, takenAt: now - age * day }));
  shots.push({ id: 'future', takenAt: now + day }, { id: 'broken' });
  assert.deepEqual(snapshotsOffered(shots, now).map(s => s.id), ['s0', 's1', 's2', 's3']);
  assert.deepEqual(snapshotsExpired(shots, now).map(s => s.id), ['s4', 's5']);
});

test('a snapshot download takes the run the owner was on when it was taken', async () => {
  const { runAt } = await import('./export-plan.js');
  const runs = [
    { slot: 10, ownerId: 'p', retired: true, retiredAt: null },
    { slot: 20, ownerId: 'p', retired: true, retiredAt: 1000 },
    { slot: 30, ownerId: 'p', retired: true, retiredAt: 2000 },
    { slot: 40, ownerId: 'p', retired: false, retiredAt: null },
    { slot: 15, ownerId: 'q', retired: false, retiredAt: null },
  ];
  assert.equal(runAt(runs, 'p', 500).slot, 20);
  assert.equal(runAt(runs, 'p', 1500).slot, 30, 'died since: the run they lost');
  assert.equal(runAt(runs, 'p', 2500).slot, 40);
  assert.equal(runAt(runs, 'nobody', 2500), null);
});

test('the explored Nether joined to the patch comes along, but never another portal owner\'s patch', async () => {
  const { netherReach, netherChunks, patchSlotOf, NETHER_REACH_CHUNKS } = await import('./export-plan.js');
  const slot = 1;
  const patch = netherChunks(slot);
  assert.equal(patchSlotOf(patch.x0 + 1, patch.z0 + 1), slot);
  // A trail west from inside the patch, a lone chunk not joined to it, and a trail east into
  // the next patch, where someone else has a portal.
  const west = Array.from({ length: 6 }, (_, i) => [patch.x0 - i, patch.z0 + 2]);
  const lone = [patch.x0 - 20, patch.z1 + 20];
  const east = Array.from({ length: 12 }, (_, i) => [patch.x1 + i, patch.z0 + 2]);
  const neighbour = patchSlotOf(patch.x1 + 9, patch.z0 + 2);
  assert.notEqual(neighbour, slot);
  const theirs = { x: (patch.x1 + 9) * 16, z: (patch.z0 + 2) * 16 };
  const reach = netherReach({ slot, explored: [...west, lone, ...east], portals: [theirs] });
  const keys = new Set(reach.map(c => c.join(',')));
  for (const [x, z] of west.filter(([x]) => x < patch.x0)) {
    assert.ok(keys.has(`${x},${z}`), 'the trail west comes along');
  }
  assert.ok(!keys.has(lone.join(',')), 'a lone chunk not joined to the patch stays');
  for (const [x, z] of east) {
    assert.equal(keys.has(`${x},${z}`), x > patch.x1 && patchSlotOf(x, z) !== neighbour, `east ${x}`);
  }
  // Without their portal the whole trail east is ours; and the reach is bounded.
  assert.equal(netherReach({ slot, explored: east }).length, east.filter(([x]) => x > patch.x1).length);
  const long = Array.from({ length: NETHER_REACH_CHUNKS + 10 }, (_, i) => [patch.x0 - i, patch.z0]);
  assert.equal(netherReach({ slot, explored: long }).length, NETHER_REACH_CHUNKS);
});

test('the plan carries the explored Nether as its own area', async () => {
  const { exportPlan: plan, netherChunks } = await import('./export-plan.js');
  const patch = netherChunks(2);
  const result = plan({ slot: 2, spawn: { x: 0, y: 64, z: 0 }, nether: { explored: [[patch.x0, patch.z0], [patch.x0 - 1, patch.z0]], portals: [] } });
  const explored = result.areas.find(area => area.label === 'nether-explored');
  assert.deepEqual(explored.chunks, [[patch.x0 - 1, patch.z0]]);
  assert.equal(plan({ slot: 2, spawn: { x: 0, y: 64, z: 0 } }).areas.some(area => area.label === 'nether-explored'), false);
});
