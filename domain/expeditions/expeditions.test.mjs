import test from 'node:test';
import assert from 'node:assert/strict';

import { EXPEDITIONS, GATE_ORDER, findExpedition } from './expedition-catalog.js';
import { completedForRun, isUnlocked, unlockText } from './expedition-unlocks.js';
import {
  EMPTY_MS, INSTANCE_SIZE, InstanceState, MAX_OPEN, PARKED_MS, instanceArea, instanceCentre, instanceIndexAt, isDueForClearing,
  markOpen, mayJoin, noteOccupancy, normalizeInstance, openInstance, park, startClearing, unpark, withExtraBounds,
} from './instance-pool.js';
import { clearPlan } from './instance-clearing.js';
import { ISLAND_CENTRE, buildIslandBlueprint, gateAt, gateLayout, isExpeditionGround, isOnIsland } from './expedition-island.js';
import { BLUEPRINTS } from './blueprints/index.js';
import { MAX_FILL_BLOCKS } from './blueprints/blueprint-kit.js';
import { portalRing } from './blueprints/stronghold.js';
import { isRingComplete, isRingFrame } from './end-portal.js';
import { MOB_RULES, nextMob } from './expedition-mobs.js';
import { checkMayEnter, checkMayTrip, normalizeReturnPoint } from './expedition-trips.js';
import { challengesIn } from '../challenges/challenge-catalog.js';
import { createRandom } from '../shared/value-objects/seeded-random.js';

const ids = tier => challengesIn(tier).map(entry => entry.id);
const volume = step => ['x', 'y', 'z'].reduce((total, axis) => total * (Math.abs(step.to[axis] - step.from[axis]) + 1), 1);

test('every expedition has a gate, and gates never share a place', () => {
  for (const expedition of EXPEDITIONS) {
    assert.ok(GATE_ORDER.includes(expedition.id), expedition.id);
    assert.ok(BLUEPRINTS[expedition.id], `${expedition.id} has a blueprint`);
  }
  assert.equal(new Set(GATE_ORDER).size, 16);
  const pads = GATE_ORDER.flatMap(id => gateLayout(id).pad.map(cell => `${cell.x},${cell.z}`));
  assert.equal(new Set(pads).size, pads.length);
});

test('gates open with the challenge tiers', () => {
  const dungeon = findExpedition('dungeon');
  const trial = findExpedition('trial_chamber');
  const stronghold = findExpedition('stronghold');
  assert.equal(isUnlocked(dungeon, []), false);
  assert.equal(isUnlocked(dungeon, ids('sprout').slice(0, 5)), true, 'Settler opens after 5 Sprout');
  const throughBuilder = [...ids('sprout').slice(0, 5), ...ids('settler').slice(0, 5), ...ids('builder').slice(0, 5)];
  assert.equal(isUnlocked(trial, throughBuilder), true, 'Master opens after 5 Builder');
  assert.equal(isUnlocked(stronghold, throughBuilder), false);
  assert.equal(isUnlocked(stronghold, [...throughBuilder, ...ids('master').slice(0, 5)]), true);
  assert.equal(isUnlocked(dungeon, ['made_up', 'timber']), false, 'unknown ids count for nothing');
  assert.match(unlockText(stronghold), /5 Master/);
  assert.match(unlockText(dungeon), /Settler/);
});

test('challenges only count for the run they belong to', () => {
  const fact = { playerId: 'p', run: 2, completed: ['timber'] };
  assert.deepEqual(completedForRun(fact, { active: true, run: 2 }), ['timber']);
  assert.deepEqual(completedForRun(fact, { active: true, run: 3 }), [], 'a Hardcore restart closes the gates');
  assert.deepEqual(completedForRun(fact, { active: false, run: 2 }), []);
  assert.deepEqual(completedForRun(null, { active: true, run: 2 }), []);
});

test('instance squares are whole chunks, far from the islands, and found by position', () => {
  const area = instanceArea(3);
  assert.equal(area.min.x % 16, 0);
  assert.equal(Math.abs(area.min.z % 16), 0);
  assert.equal((area.max.x - area.min.x + 1) / 16 * ((area.max.z - area.min.z + 1) / 16) <= 100, true, 'one ticking area');
  assert.equal(instanceIndexAt(instanceCentre(3), 'minecraft:overworld'), 3);
  assert.equal(instanceIndexAt({ x: area.max.x + 1, y: 64, z: area.min.z }, 'minecraft:overworld'), null, 'the gap between squares');
  assert.equal(instanceIndexAt(instanceCentre(3), 'minecraft:nether'), null);
  assert.equal(instanceIndexAt({ x: 0, y: 64, z: 0 }, 'minecraft:overworld'), null);
});

test('one expedition per owner, a cap on open ones, and the lowest free square', () => {
  const now = 1000;
  const first = openInstance([], { expeditionId: 'dungeon', ownerId: 'a', ownerName: 'Ann', seed: 1, now });
  assert.equal(first.index, 0);
  assert.equal(first.state, InstanceState.BUILDING);
  assert.throws(() => openInstance([first], { expeditionId: 'camp', ownerId: 'a', seed: 2, now }), { code: 'already_open' });
  const second = openInstance([first], { expeditionId: 'camp', ownerId: 'b', seed: 2, now });
  assert.equal(second.index, 1);
  const full = Array.from({ length: MAX_OPEN }, (_, index) => normalizeInstance({ index, expeditionId: 'camp', ownerId: `o${index}`, state: InstanceState.OPEN }));
  assert.throws(() => openInstance(full, { expeditionId: 'camp', ownerId: 'z', seed: 3, now }), { code: 'pool_full' });
  const clearing = full.map((instance, index) => (index === 0 ? startClearing(instance) : instance));
  assert.equal(openInstance(clearing, { expeditionId: 'camp', ownerId: 'z', seed: 3, now }).index, MAX_OPEN, 'a clearing square is not reused until gone');
  assert.deepEqual(normalizeInstance(JSON.parse(JSON.stringify(first))), first);
});

test('an empty instance is cleared after a while, unless someone logged out inside it', () => {
  let instance = markOpen(openInstance([], { expeditionId: 'dungeon', ownerId: 'a', seed: 1, now: 0 }), 0);
  instance = noteOccupancy(instance, { occupied: true, now: 10 });
  assert.equal(instance.emptySince, null);
  assert.equal(noteOccupancy(instance, { occupied: true, now: 20 }), instance, 'unchanged when nothing changes');
  instance = noteOccupancy(instance, { occupied: false, now: 100 });
  assert.equal(isDueForClearing(instance, 100 + EMPTY_MS - 1), false);
  assert.equal(isDueForClearing(instance, 100 + EMPTY_MS), true);
  const parked = park(instance, 'a', 100);
  assert.equal(isDueForClearing(parked, 100 + EMPTY_MS), false);
  assert.equal(isDueForClearing(parked, 100 + PARKED_MS), true, 'not forever');
  assert.equal(isDueForClearing(unpark(parked, 'a'), 100 + EMPTY_MS), true);
  assert.equal(isDueForClearing(startClearing(instance), 100 + EMPTY_MS), false);
});

test('teammates in either direction share expeditions', () => {
  const instance = normalizeInstance({ index: 0, expeditionId: 'camp', ownerId: 'a', state: InstanceState.OPEN });
  const rosters = [{ ownerId: 'a', members: [{ playerId: 'm' }] }, { ownerId: 'b', members: [{ playerId: 'a' }] }];
  assert.equal(mayJoin(instance, 'a', rosters), true);
  assert.equal(mayJoin(instance, 'm', rosters), true);
  assert.equal(mayJoin(instance, 'b', rosters), true);
  assert.equal(mayJoin(instance, 'x', rosters), false);
});

test('Expedition Island: pads, arrival, the bridge, and a solid gate veil', () => {
  const island = buildIslandBlueprint();
  const layout = gateLayout('dungeon');
  const on = cell => ({ x: cell.x + 0.5, y: ISLAND_CENTRE.y + 1, z: cell.z + 0.5 });
  assert.equal(gateAt(on(layout.pad[0]), 'minecraft:overworld'), 'dungeon');
  assert.equal(gateAt({ ...on(layout.pad[0]), y: ISLAND_CENTRE.y + 2.5 }, 'minecraft:overworld'), null, 'jumping does not count');
  assert.equal(gateAt(layout.returnSpot, 'minecraft:overworld'), null, 'coming back does not reopen the gate');
  assert.ok(isOnIsland(layout.returnSpot, 'minecraft:overworld'));
  assert.ok(isExpeditionGround({ x: 0, y: ISLAND_CENTRE.y, z: -10 }, 'minecraft:overworld'), 'the bridge');
  assert.equal(isExpeditionGround({ x: 0, y: 64, z: 0 }, 'minecraft:overworld'), false, 'the lobby is its own');
  assert.ok(island.steps.every(step => step.op !== 'fill' || volume(step) <= MAX_FILL_BLOCKS));
  assert.ok(island.bounds.max.z <= -4 && island.bounds.min.z >= ISLAND_CENTRE.z - 22);
});

test('every blueprint stays inside its square and within Bedrock fill limits', () => {
  for (const expedition of EXPEDITIONS) {
    const blueprint = BLUEPRINTS[expedition.id];
    const centre = instanceCentre(5);
    const area = instanceArea(5);
    const steps = blueprint.steps(centre, expedition, 42);
    const layout = blueprint.layout(centre);
    for (const step of steps) {
      for (const point of [step.at, step.from, step.to].filter(Boolean)) {
        for (const axis of ['x', 'y', 'z']) {
          assert.ok(point[axis] >= area.min[axis] && point[axis] <= area.max[axis], `${expedition.id} ${step.op} ${axis}=${point[axis]}`);
        }
      }
      if (step.op === 'fill') {
        assert.ok(volume(step) <= MAX_FILL_BLOCKS, `${expedition.id} fill of ${volume(step)}`);
      }
    }
    assert.equal(instanceIndexAt(layout.arrival, 'minecraft:overworld'), 5);
    assert.equal(layout.exitPad.length, 3);
    const solid = new Set(steps.filter(step => step.op === 'block' && step.block !== 'minecraft:air').map(step => `${step.at.x},${step.at.y},${step.at.z}`));
    const floor = { x: Math.floor(layout.arrival.x), y: layout.arrival.y, z: Math.floor(layout.arrival.z) };
    assert.equal(solid.has(`${floor.x},${floor.y},${floor.z}`), false, `${expedition.id} arrival is not inside a block`);
    assert.deepEqual(blueprint.steps(centre, expedition, 42), steps, `${expedition.id} is the same for the same seed`);
  }
  assert.ok(INSTANCE_SIZE >= 128 + 16);
});

test('clearing covers the square and anything a structure placed past it', () => {
  const instance = normalizeInstance({ index: 2, expeditionId: 'trial_chamber', ownerId: 'a', state: InstanceState.CLEARING });
  const area = instanceArea(2);
  const tiles = clearPlan(instance);
  const fills = tiles.flatMap(tile => tile.steps.filter(step => step.op === 'fill'));
  assert.equal(fills.reduce((sum, step) => sum + volume(step), 0), INSTANCE_SIZE * INSTANCE_SIZE * (area.max.y - area.min.y + 1));
  assert.ok(fills.every(step => volume(step) <= MAX_FILL_BLOCKS && step.block === 'minecraft:air'));
  assert.ok(tiles.every(tile => tile.steps[0].op === 'sweep'));
  const wider = withExtraBounds(instance, { min: { x: area.min.x - 9, y: 10, z: area.min.z }, max: { x: area.max.x, y: 70, z: area.max.z } });
  assert.equal(Math.min(...clearPlan(wider).map(tile => tile.bounds.min.x)), area.min.x - 9);
  assert.equal(withExtraBounds(instance, { min: { x: area.min.x + 1, y: 20, z: area.min.z + 1 }, max: { x: area.min.x + 5, y: 40, z: area.min.z + 5 } }), instance);
});

test('the portal ring lights only with all twelve eyes', () => {
  const ring = portalRing(instanceCentre(0));
  assert.equal(ring.frames.length, 12);
  assert.equal(isRingComplete(Array(12).fill(true)), true);
  assert.equal(isRingComplete([...Array(11).fill(true), false]), false);
  assert.equal(isRingComplete([...Array(11).fill(true), null]), false);
  assert.equal(isRingFrame(ring, ring.frames[3].at), true);
  assert.equal(isRingFrame(ring, ring.inner.min), false);
});

test('monsters stop at the cap; trips need solid ground and an open gate', () => {
  const random = createRandom(7);
  const anchors = [{ x: 0, y: 40, z: 0 }];
  assert.ok(MOB_RULES.dungeon.types.includes(nextMob(MOB_RULES.dungeon, anchors, 0, random).type));
  assert.equal(nextMob(MOB_RULES.dungeon, anchors, MOB_RULES.dungeon.cap, random), null);
  assert.throws(() => checkMayTrip({ onGround: false }), { code: 'not_on_ground' });
  assert.throws(() => checkMayEnter({ active: true, unlocked: false, expedition: findExpedition('camp') }), { code: 'locked' });
  assert.throws(() => checkMayEnter({ active: false, unlocked: true, expedition: findExpedition('camp') }), { code: 'no_island' });
  assert.equal(normalizeReturnPoint({ playerId: 'p', location: { x: 1, y: 2 } }).location, null);
});

test('the ruined portal is a small scrap of the Nether: nothing to take but Nether things', async () => {
  const { ruinedPortal, PLATFORM_RADIUS } = await import('./blueprints/surface.js');
  const { exitArchBounds, isInBounds } = await import('./blueprints/blueprint-kit.js');
  const { instanceCentre } = await import('./instance-pool.js');
  const centre = instanceCentre(3);
  const steps = ruinedPortal.steps(centre, null, 42);
  const arch = exitArchBounds(ruinedPortal.layout(centre));
  const nether = new Set(['minecraft:netherrack', 'minecraft:magma', 'minecraft:lava', 'minecraft:obsidian', 'minecraft:crying_obsidian', 'minecraft:gold_block', 'minecraft:chest']);
  for (const step of steps.filter(entry => entry.op === 'block' || entry.op === 'fill')) {
    const at = step.at ?? step.from;
    if (isInBounds(at, arch)) {
      continue; // the locked exit arch
    }
    assert.ok(nether.has(step.block), `${step.block} is not a Nether block`);
    assert.ok(Math.hypot(at.x - centre.x, at.z - centre.z) <= PLATFORM_RADIUS, 'within the platform');
  }
  const floor = new Set(steps.filter(step => step.op === 'block' && step.at.y === 63).map(step => `${step.at.x},${step.at.z}`));
  const { arrival } = ruinedPortal.layout(centre);
  assert.ok(floor.has(`${Math.floor(arrival.x)},${Math.floor(arrival.z)}`), 'players arrive on solid ground');
  for (let dx = -2; dx <= 2; dx += 1) {
    assert.ok(floor.has(`${centre.x + dx},${centre.z + 7}`), 'the exit arch stands on the platform');
  }
});

test('the exit arch box covers every block of every exit', async () => {
  const { BLUEPRINTS } = await import('./blueprints/index.js');
  const { exitArchBounds, exitSteps, isInBounds } = await import('./blueprints/blueprint-kit.js');
  const { instanceCentre } = await import('./instance-pool.js');
  for (const [id, blueprint] of Object.entries(BLUEPRINTS)) {
    const layout = blueprint.layout(instanceCentre(1));
    const bounds = exitArchBounds(layout);
    for (const step of exitSteps(layout)) {
      for (const corner of [step.at ?? step.from, step.to ?? step.at]) {
        assert.ok(isInBounds(corner, bounds), `${id}: ${JSON.stringify(corner)} outside the arch box`);
      }
    }
    assert.equal(isInBounds(layout.arrival, bounds), false, `${id}: players do not arrive inside the arch`);
  }
});

test('no wild mobs in expeditions, but their own mobs, bred ones, and items stay', async () => {
  const { findExpedition, removesSpawnedMob } = await import('./expedition-catalog.js');
  const wild = (extra = {}) => ({ isMob: true, isMonster: false, ours: false, cause: 'Spawned', ...extra });
  for (const id of ['ruined_portal', 'dungeon', 'amethyst_geode', 'camp', 'trail_ruins', 'stronghold']) {
    const expedition = findExpedition(id);
    assert.equal(removesSpawnedMob(expedition, wild({ isMonster: true })), true, `${id}: a wild zombie`);
    assert.equal(removesSpawnedMob(expedition, wild()), true, `${id}: a wild cow or bat`);
  }
  const portal = findExpedition('ruined_portal');
  assert.equal(removesSpawnedMob(portal, wild({ isMonster: true, ours: true })), false, 'the expedition\'s own monsters');
  assert.equal(removesSpawnedMob(portal, wild({ cause: 'Born' })), false, 'bred by players');
  assert.equal(removesSpawnedMob(portal, wild({ cause: 'Loaded' })), false, 'already there');
  assert.equal(removesSpawnedMob(portal, wild({ isMob: false })), false, 'items, arrows, armour stands');
  const chamber = findExpedition('trial_chamber');
  assert.equal(removesSpawnedMob(chamber, wild({ isMonster: true })), false, 'trial spawner monsters stay');
  assert.equal(removesSpawnedMob(chamber, wild()), true, 'but no animals or bats');
  assert.equal(removesSpawnedMob(null, wild()), false, 'outside expeditions');
});
