import test from 'node:test';
import assert from 'node:assert/strict';

import { EXPEDITIONS, GATE_ORDER, findExpedition } from './expedition-catalog.js';
import { completedForRun, isUnlocked, unlockText } from './expedition-unlocks.js';
import {
  EMPTY_MS, INSTANCE_SIZE, InstanceState, instanceArea, instanceCentre, instanceIndexAt, isDueForClearing,
  markOpen, noteOccupancy, normalizeInstance, openInstance, startClearing, teamCopy, withExtraBounds,
} from './instance-pool.js';
import {
  bind, boundIndex, isOnTeamOf, normalizeExplorer, releaseOnHardcoreDeath, teamChoices, unbind, withoutWarning,
} from './expedition-bindings.js';
import { clearPlan } from './instance-clearing.js';
import { ISLAND_CENTRE, buildIslandBlueprint, gateAt, gateLayout, gateSignText, isExpeditionGround, isOnIsland } from './expedition-island.js';
import { BLUEPRINTS } from './blueprints/index.js';
import { BEDROCK, GROUND_BLOCKS, MAX_FILL_BLOCKS, exitArchBounds, isInBounds } from './blueprints/blueprint-kit.js';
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
  // Gumdum, 2026-12-04: a gate needs the whole tier (its full title), not just the next tier open.
  assert.equal(isUnlocked(dungeon, []), false);
  assert.equal(isUnlocked(dungeon, ids('sprout').slice(0, 5)), false, '5 Sprout is not enough');
  assert.equal(isUnlocked(dungeon, ids('sprout')), true, 'every Sprout challenge opens the Settler gates');
  const throughBuilder = [...ids('sprout'), ...ids('settler'), ...ids('builder')];
  assert.equal(isUnlocked(findExpedition('trail_ruins'), ids('sprout')), false);
  assert.equal(isUnlocked(findExpedition('trail_ruins'), [...ids('sprout'), ...ids('settler')]), true);
  assert.equal(isUnlocked(trial, throughBuilder.slice(0, -1)), false);
  assert.equal(isUnlocked(trial, throughBuilder), true, 'every Builder challenge opens the trial chamber');
  assert.equal(isUnlocked(stronghold, [...throughBuilder, ...ids('master').slice(0, 5)]), false);
  assert.equal(isUnlocked(stronghold, [...throughBuilder, ...ids('master')]), true);
  assert.equal(isUnlocked(dungeon, ['made_up', 'timber']), false, 'unknown ids count for nothing');
  assert.match(unlockText(stronghold), /every Master challenge/);
  assert.match(unlockText(dungeon), /every Sprout challenge/);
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

test('one copy per team, expedition, and life, in the lowest free square', () => {
  const now = 1000;
  const first = openInstance([], { expeditionId: 'dungeon', ownerId: 'a', ownerName: 'Ann', startedBy: 'b', seed: 1, now });
  assert.equal(first.index, 0);
  assert.equal(first.state, InstanceState.BUILDING);
  assert.equal(first.startedBy, 'b');
  assert.throws(() => openInstance([first], { expeditionId: 'dungeon', ownerId: 'a', seed: 2, now }), { code: 'already_built' });
  const camp = openInstance([first], { expeditionId: 'camp', ownerId: 'a', seed: 2, now });
  assert.equal(camp.index, 1, 'a team may have every expedition at once');
  const nextLife = openInstance([first, camp], { expeditionId: 'dungeon', ownerId: 'a', life: 1, seed: 3, now });
  assert.equal(nextLife.index, 2, 'a new life gets a fresh copy');
  assert.equal(teamCopy([first, camp, nextLife], { ownerId: 'a', expeditionId: 'dungeon', life: 1 }), nextLife);
  assert.equal(teamCopy([startClearing(first)], { ownerId: 'a', expeditionId: 'dungeon', life: 0 }), null);
  assert.equal(openInstance([startClearing(first)], { expeditionId: 'dungeon', ownerId: 'a', seed: 4, now }).index, 1, 'a clearing square is not reused until gone');
  assert.deepEqual(normalizeInstance(JSON.parse(JSON.stringify(first))), first);
  const old = normalizeInstance({ index: 4, expeditionId: 'camp', ownerId: 'a', state: 'open', parked: [{ playerId: 'a', since: 1 }] });
  assert.deepEqual([old.life, old.startedBy, old.revision, old.parked], [0, 'a', 1, undefined], 'a copy from before 0.2.0 reads as life 0, revision 1');
  assert.equal(first.revision, 2, 'new copies stand on bedrock');
});

test('operator test copies are cleared once empty for a while', () => {
  let instance = markOpen(openInstance([], { expeditionId: 'dungeon', ownerId: 'operator', seed: 1, now: 0 }), 0);
  instance = noteOccupancy(instance, { occupied: true, now: 10 });
  assert.equal(instance.emptySince, null);
  assert.equal(noteOccupancy(instance, { occupied: true, now: 20 }), instance, 'unchanged when nothing changes');
  instance = noteOccupancy(instance, { occupied: false, now: 100 });
  assert.equal(isDueForClearing(instance, 100 + EMPTY_MS - 1), false);
  assert.equal(isDueForClearing(instance, 100 + EMPTY_MS), true);
  assert.equal(isDueForClearing(startClearing(instance), 100 + EMPTY_MS), false);
});

test('bindings: the first copy for good, released only by a Hardcore death', () => {
  let ann = normalizeExplorer({ playerId: 'a' });
  assert.deepEqual([ann.life, ann.bindings, ann.skipWarning], [0, {}, false]);
  ann = bind(ann, 'camp', 3);
  assert.equal(boundIndex(ann, 'camp'), 3);
  assert.equal(boundIndex(ann, 'dungeon'), null);
  assert.equal(bind(ann, 'camp', 3), ann);
  assert.throws(() => bind(ann, 'camp', 4), { code: 'bound_elsewhere' });
  assert.equal(boundIndex(unbind(ann, 'camp'), 'camp'), null);
  ann = withoutWarning(bind(ann, 'dungeon', 0));
  const dead = releaseOnHardcoreDeath(ann);
  assert.deepEqual([dead.life, dead.bindings, dead.skipWarning], [1, {}, true]);
  assert.deepEqual(normalizeExplorer(JSON.parse(JSON.stringify(ann))), ann);
  assert.deepEqual(normalizeExplorer({ playerId: 'a', bindings: { camp: -1, dungeon: 'x', geode: 2 } }).bindings, { geode: 2 });
});

test('teams: your own first, then every team you are on', () => {
  const rosters = [{ ownerId: 'a', ownerName: 'Ann', members: [{ playerId: 'm' }] }, { ownerId: 'b', ownerName: 'Bo', members: [{ playerId: 'a' }, { playerId: 'm' }] }];
  assert.deepEqual(teamChoices(rosters, 'm', 'Mo').map(team => [team.ownerId, team.ownerName, team.own]), [['m', 'Mo', true], ['a', 'Ann', false], ['b', 'Bo', false]]);
  assert.deepEqual(teamChoices(rosters, 'x').map(team => team.ownerId), ['x']);
  assert.equal(isOnTeamOf(rosters, 'a', 'a'), true);
  assert.equal(isOnTeamOf(rosters, 'm', 'a'), true);
  assert.equal(isOnTeamOf(rosters, 'b', 'a'), false, 'owning a team Ann is on does not put Bo on Ann\'s');
  assert.equal(isOnTeamOf(rosters, 'x', 'b'), false);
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
  const signs = island.steps.filter(step => step.op === 'sign');
  assert.equal(signs.length, GATE_ORDER.length, 'a sign over every gate');
  assert.ok(signs.every(step => isInBounds(step.at, island.bounds)));
  const dungeonSign = signs.find(step => step.text === gateSignText('dungeon'));
  assert.equal(dungeonSign.facing, 'south', 'north-wall signs face the middle');
  assert.equal(dungeonSign.at.y, ISLAND_CENTRE.y + 5);
  assert.equal(gateSignText('dungeon').replace(/§./g, ''), 'Dungeon\nAll Sprout');
  assert.equal(gateSignText('stronghold').replace(/§./g, ''), 'Stronghold\nAll Master');
  assert.equal(gateSignText('pillager_outpost'), 'Pillager Outpost\nComing later');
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
      if (step.op === 'fill' || step.op === 'replace') {
        assert.ok(volume(step) <= MAX_FILL_BLOCKS, `${expedition.id} ${step.op} of ${volume(step)}`);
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
  assert.equal(MOB_RULES.dungeon, undefined, 'the dungeon has a real spawner instead');
  assert.ok(MOB_RULES.stronghold.types.includes(nextMob(MOB_RULES.stronghold, anchors, 0, random).type));
  assert.equal(nextMob(MOB_RULES.stronghold, anchors, MOB_RULES.stronghold.cap, random), null);
  assert.throws(() => checkMayTrip({ onGround: false }), { code: 'not_on_ground' });
  assert.throws(() => checkMayEnter({ active: true, unlocked: false, expedition: findExpedition('camp') }), { code: 'locked' });
  assert.throws(() => checkMayEnter({ active: false, unlocked: true, expedition: findExpedition('camp') }), { code: 'no_island' });
  assert.equal(normalizeReturnPoint({ playerId: 'p', location: { x: 1, y: 2 } }).location, null);
});

test('the ruined portal stands on bedrock: nothing to take but Nether things', async () => {
  const { ruinedPortal, PLATFORM_RADIUS, NETHERRACK_RADIUS } = await import('./blueprints/surface.js');
  const centre = instanceCentre(3);
  const steps = ruinedPortal.steps(centre, null, 42);
  const arch = exitArchBounds(ruinedPortal.layout(centre));
  const nether = new Set(['minecraft:netherrack', 'minecraft:magma', 'minecraft:lava', 'minecraft:obsidian', 'minecraft:crying_obsidian', 'minecraft:gold_block', 'minecraft:chest', BEDROCK]);
  for (const step of steps.filter(entry => entry.op === 'block' || entry.op === 'fill')) {
    const at = step.at ?? step.from;
    if (isInBounds(at, arch)) {
      continue; // the locked exit arch
    }
    assert.ok(nether.has(step.block), `${step.block} is not a Nether block`);
    assert.ok(Math.hypot(at.x - centre.x, at.z - centre.z) <= PLATFORM_RADIUS, 'within the platform');
    if (step.block === 'minecraft:netherrack' || step.block === 'minecraft:magma') {
      assert.ok(Math.hypot(at.x - centre.x - 0.5, at.z - centre.z + 2) < NETHERRACK_RADIUS, 'netherrack only round the frame');
    }
  }
  const netherrack = steps.filter(step => step.block === 'minecraft:netherrack' || step.block === 'minecraft:magma').length;
  assert.ok(netherrack > 0 && netherrack <= 30, `${netherrack} netherrack and magma`);
  const floor = new Set(steps.filter(step => step.op === 'block' && step.at.y === 63).map(step => `${step.at.x},${step.at.z}`));
  const { arrival } = ruinedPortal.layout(centre);
  assert.ok(floor.has(`${Math.floor(arrival.x)},${Math.floor(arrival.z)}`), 'players arrive on solid ground');
  for (let dx = -2; dx <= 2; dx += 1) {
    assert.ok(floor.has(`${centre.x + dx},${centre.z + 7}`), 'the exit arch stands on the platform');
  }
});

// Plays a blueprint's fill, block, and replace steps into a map, like a world would.
function play(steps) {
  const world = new Map();
  const box = step => {
    const from = step.at ?? step.from;
    const to = step.at ?? step.to;
    const cells = [];
    for (let x = Math.min(from.x, to.x); x <= Math.max(from.x, to.x); x += 1) {
      for (let y = Math.min(from.y, to.y); y <= Math.max(from.y, to.y); y += 1) {
        for (let z = Math.min(from.z, to.z); z <= Math.max(from.z, to.z); z += 1) {
          cells.push(`${x},${y},${z}`);
        }
      }
    }
    return cells;
  };
  for (const step of steps) {
    if (step.op === 'block' || step.op === 'fill') {
      box(step).forEach(cell => world.set(cell, step.block));
    } else if (step.op === 'replace') {
      box(step).filter(cell => step.only.includes(world.get(cell) ?? 'minecraft:air')).forEach(cell => world.set(cell, step.block));
    } else if (step.op === 'structure') {
      world.set(box(step)[0], step.name);
    }
  }
  return world;
}

test('no expedition leaves any dirt, grass, or stone to take: the ground is bedrock', () => {
  for (const expedition of EXPEDITIONS) {
    if (expedition.id === 'trial_chamber' || expedition.id === 'trail_ruins') {
      continue; // the same helpers as the others, but too big to play out here; checked below
    }
    const world = play(BLUEPRINTS[expedition.id].steps(instanceCentre(1), expedition, 42));
    const left = [...world.values()].filter(id => GROUND_BLOCKS.includes(id));
    assert.deepEqual(left, [], `${expedition.id} leaves ${left.length} ground blocks`);
    assert.ok([...world.values()].includes(BEDROCK), `${expedition.id} stands on bedrock`);
  }
  for (const id of ['trial_chamber', 'trail_ruins']) {
    const steps = BLUEPRINTS[id].steps(instanceCentre(1), findExpedition(id), 42);
    const bedrock = steps.filter(step => step.op === 'replace' && step.block === BEDROCK);
    const ground = steps.filter(step => step.op === 'fill' && GROUND_BLOCKS.includes(step.block));
    const lastGround = steps.lastIndexOf(ground.at(-1));
    assert.ok(steps.indexOf(bedrock[0]) > lastGround, `${id}: bedrock comes after the ground`);
    const covered = bedrock.reduce((sum, step) => sum + volume(step), 0);
    const all = ground.reduce((sum, step) => sum + volume(step), 0);
    assert.equal(covered, all, `${id}: the bedrock pass covers all the ground`);
  }
});

test('the dungeon has a spawner in the middle and a stairway down to its wall', async () => {
  const { DUNGEON_SPAWNERS, spawnerStructure } = await import('./blueprints/underground.js');
  const centre = instanceCentre(1);
  const mobs = new Set();
  for (let seed = 1; seed <= 40; seed += 1) {
    const steps = BLUEPRINTS.dungeon.steps(centre, findExpedition('dungeon'), seed);
    const spawner = steps.filter(step => step.op === 'structure');
    assert.equal(spawner.length, 1);
    assert.deepEqual(spawner[0].at, { x: centre.x, y: centre.y - 17, z: centre.z });
    mobs.add(spawner[0].name);
  }
  assert.deepEqual([...mobs].sort(), [...new Set(DUNGEON_SPAWNERS)].map(spawnerStructure).sort(), 'every kind turns up');
  const world = play(BLUEPRINTS.dungeon.steps(centre, findExpedition('dungeon'), 1));
  const at = (dx, y, dz) => world.get(`${centre.x + dx},${y},${centre.z + dz}`) ?? 'minecraft:air';
  assert.equal(at(18, 62, 0), 'minecraft:air', 'the stairway opens at the surface');
  assert.equal(at(5, 49, 0), 'minecraft:air', 'and reaches the room');
  assert.equal(at(5, 48, 0), BEDROCK, 'on bedrock steps');
  assert.equal(at(4, 49, 0), 'minecraft:cobblestone', 'players break in through the wall');
  assert.equal(at(0, 46, 0), 'minecraft:mossy_cobblestone');
  assert.equal(at(-3, 47, 3), 'minecraft:chest');
});

test('the camp holds two wool at most', () => {
  for (let seed = 1; seed <= 20; seed += 1) {
    const steps = BLUEPRINTS.camp.steps(instanceCentre(1), findExpedition('camp'), seed);
    const wool = steps.filter(step => /_wool$/.test(step.block ?? '')).length;
    assert.ok(wool <= 2, `seed ${seed}: ${wool} wool`);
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
  for (const id of ['ruined_portal', 'amethyst_geode', 'camp', 'trail_ruins', 'stronghold']) {
    const expedition = findExpedition(id);
    assert.equal(removesSpawnedMob(expedition, wild({ isMonster: true })), true, `${id}: a wild zombie`);
    assert.equal(removesSpawnedMob(expedition, wild()), true, `${id}: a wild cow or bat`);
  }
  const portal = findExpedition('ruined_portal');
  assert.equal(removesSpawnedMob(portal, wild({ isMonster: true, ours: true })), false, 'the expedition\'s own monsters');
  assert.equal(removesSpawnedMob(portal, wild({ cause: 'Born' })), false, 'bred by players');
  assert.equal(removesSpawnedMob(portal, wild({ cause: 'Loaded' })), false, 'already there');
  assert.equal(removesSpawnedMob(portal, wild({ isMob: false })), false, 'items, arrows, armour stands');
  for (const id of ['trial_chamber', 'dungeon']) {
    const spawners = findExpedition(id);
    assert.equal(removesSpawnedMob(spawners, wild({ isMonster: true })), false, `${id}: spawner monsters stay`);
    assert.equal(removesSpawnedMob(spawners, wild()), true, `${id}: but no animals or bats`);
  }
  assert.equal(removesSpawnedMob(null, wild()), false, 'outside expeditions');
});
