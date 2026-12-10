import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';

import { EXPEDITIONS, GATE_ORDER, findExpedition, removesSpawnedMob } from './expedition-catalog.js';
import { progressForRun, isUnlocked, unlockText, signLine } from './expedition-unlocks.js';
import {
  EMPTY_MS, INSTANCE_CEILING_Y, INSTANCE_FLOOR_Y, INSTANCE_SIZE, InstanceState, instanceArea, instanceCentre, instanceIndexAt, isDueForClearing,
  markOpen, noteOccupancy, normalizeInstance, openInstance, startClearing, teamCopy, withExtraBounds,
} from './instance-pool.js';
import {
  bind, boundIndex, isOnTeamOf, normalizeExplorer, noteRun, startNewLife, teamChoices, unbind, withoutWarning,
} from './expedition-bindings.js';
import { clearPlan } from './instance-clearing.js';
import { ISLAND_CENTRE, buildIslandBlueprint, gateAt, gateLayout, gateSignText, isExpeditionGround, isOnIsland } from './expedition-island.js';
import { BLUEPRINTS } from './blueprints/index.js';
import { BEDROCK, GRASS, GROUND_BLOCKS, MAX_FILL_BLOCKS, exitArchBounds, isInBounds } from './blueprints/blueprint-kit.js';
import { LOCKED_GROUND, isLockedGround } from './expedition-ground.js';
import { TREASURE_MAP_ITEM, bearingTo } from './treasure-map.js';
import { isRingComplete, isRingFrame } from './end-portal.js';
import { MOB_RULES, MONSTER_PLAYER_CLEARANCE, nextMob, openSpots } from './expedition-mobs.js';
import { checkMayEnter, checkMayTrip, normalizeReturnPoint } from './expedition-trips.js';
import { challengesIn } from '../challenges/challenge-catalog.js';
import { createRandom } from '../shared/value-objects/seeded-random.js';

// The expeditions copied from the game's own structures, from captures.json.
const CAPTURED = JSON.parse(readFileSync(new URL('../../infrastructure/packaging/captures/captures.json', import.meta.url), 'utf8'));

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

test('gates open when the tier is ranked up', () => {
  const dungeon = findExpedition('dungeon');
  const trial = findExpedition('trial_chamber');
  const stronghold = findExpedition('stronghold');
  const ranked = (...ranks) => ({ completed: [], ranks });
  // Gumdum, 2026-12-04: Rank Up (every challenge of the tier, then its levels) opens its gates.
  assert.equal(isUnlocked(dungeon, null), false);
  assert.equal(isUnlocked(dungeon, { completed: ids('sprout'), ranks: [] }), false, 'finishing Sprout is not enough without the rank');
  assert.equal(isUnlocked(dungeon, ranked('sprout')), true, 'ranking up Sprout opens the Sprout gates');
  assert.equal(isUnlocked(findExpedition('trail_ruins'), ranked('sprout')), false);
  assert.equal(isUnlocked(findExpedition('trail_ruins'), ranked('sprout', 'settler')), true);
  assert.equal(isUnlocked(trial, ranked('sprout', 'settler')), false);
  assert.equal(isUnlocked(trial, ranked('sprout', 'settler', 'builder')), true, 'the Builder rank opens the trial chamber');
  assert.equal(isUnlocked(stronghold, ranked('sprout', 'settler', 'builder')), false);
  assert.equal(isUnlocked(stronghold, ranked('master')), true);
  assert.equal(isUnlocked(dungeon, ranked('made_up')), false, 'unknown tiers count for nothing');
  assert.match(unlockText(stronghold), /rank up Master.*40 levels/);
  assert.match(unlockText(dungeon), /rank up Sprout.*10 levels/);
  assert.equal(signLine(dungeon), 'Sprout rank');
});

test('challenge progress only counts for the run it belongs to', () => {
  const fact = { playerId: 'p', run: 2, completed: ['timber'], ranks: ['sprout'] };
  const plain = progress => ({ completed: [...progress.completed], ranks: [...progress.ranks] });
  assert.deepEqual(plain(progressForRun(fact, { active: true, run: 2 })), { completed: ['timber'], ranks: ['sprout'] });
  assert.deepEqual(plain(progressForRun(fact, { active: true, run: 3 })), { completed: [], ranks: [] }, 'a Hardcore restart closes the gates');
  assert.deepEqual(plain(progressForRun(fact, { active: false, run: 2 })), { completed: [], ranks: [] });
  assert.deepEqual(plain(progressForRun(null, { active: true, run: 2 })), { completed: [], ranks: [] });
  assert.deepEqual(plain(progressForRun({ playerId: 'p', run: 2, completed: [] }, { active: true, run: 2 })).ranks, [], 'a 1.3.0 fact ranks nothing');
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

test('bindings: the first copy for good, released only by starting over', () => {
  let ann = normalizeExplorer({ playerId: 'a' });
  assert.deepEqual([ann.life, ann.run, ann.bindings, ann.skipWarning], [0, null, {}, false]);
  ann = bind(ann, 'camp', 3);
  assert.equal(boundIndex(ann, 'camp'), 3);
  assert.equal(boundIndex(ann, 'dungeon'), null);
  assert.equal(bind(ann, 'camp', 3), ann);
  assert.throws(() => bind(ann, 'camp', 4), { code: 'bound_elsewhere' });
  assert.equal(boundIndex(unbind(ann, 'camp'), 'camp'), null);
  ann = withoutWarning(bind(ann, 'dungeon', 0));
  const dead = startNewLife(ann);
  assert.deepEqual([dead.life, dead.bindings, dead.skipWarning], [1, {}, true]);
  // Runs: the first one heard is only noted; a later one starts over; the same or an older one, or
  // none, changes nothing.
  const first = noteRun(ann, 3);
  assert.deepEqual([first.startedOver, first.explorer.run, first.explorer.life, first.explorer.bindings], [false, 3, 0, ann.bindings]);
  assert.equal(noteRun(first.explorer, 3).explorer, first.explorer);
  assert.equal(noteRun(first.explorer, null).explorer, first.explorer);
  assert.equal(noteRun(first.explorer, 2).startedOver, false);
  const over = noteRun(first.explorer, 4);
  assert.deepEqual([over.startedOver, over.explorer.run, over.explorer.life, over.explorer.bindings], [true, 4, 1, {}]);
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
  assert.ok(signs.every(step => step.glowing === false), 'plain signs, not glowing (Gumdum: too bright)');
  assert.ok(GATE_ORDER.every(id => !/§/.test(gateSignText(id))), 'plain text: no colour or bold codes');
  assert.equal(gateSignText('dungeon').replace(/§./g, ''), 'Dungeon\nSprout rank');
  assert.equal(gateSignText('stronghold').replace(/§./g, ''), 'Stronghold\nMaster rank');
  assert.equal(gateSignText('pillager_outpost').replace(/§./g, ''), 'Pillager Outpost\nBuilder rank');
  assert.equal(gateSignText('shipwreck').replace(/§./g, ''), 'Shipwreck\nSettler rank');
  assert.equal(gateSignText('mineshaft').replace(/§./g, ''), 'Mineshaft\nSettler rank');
  assert.equal(gateSignText('desert_temple').replace(/§./g, ''), 'Desert Temple\nBuilder rank');
  assert.equal(gateSignText('jungle_temple').replace(/§./g, ''), 'Jungle Temple\nBuilder rank');
  assert.equal(gateSignText('monument'), 'Ocean Monument\nMaster rank');
  assert.equal(gateSignText('mansion'), 'Woodland Mansion\nMaster rank');
  assert.equal(gateSignText('ancient_city'), 'Ancient City\nMaster rank');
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

test('the portal ring is the copied stronghold\'s own, and lights only with all twelve eyes', async () => {
  const { stronghold, STRONGHOLD_PORTAL, STRONGHOLD_SPAWNER } = await import('./blueprints/copies.js');
  const read = readCapture('stronghold');
  const centre = instanceCentre(0);
  const ring = stronghold.layout(centre, 1).portal;
  assert.equal(ring.frames.length, 12);
  for (const frame of STRONGHOLD_PORTAL.frames) {
    assert.equal(read(frame.at), 'minecraft:end_portal_frame', `a frame at ${frame.at}`);
  }
  for (let x = STRONGHOLD_PORTAL.inner.from[0]; x <= STRONGHOLD_PORTAL.inner.to[0]; x += 1) {
    for (let z = STRONGHOLD_PORTAL.inner.from[2]; z <= STRONGHOLD_PORTAL.inner.to[2]; z += 1) {
      assert.equal(read([x, -49, z]), 'minecraft:air', 'the portal is open inside the ring');
    }
  }
  // Each frame faces into the ring, as the game's do.
  const toward = { south: [0, 1], north: [0, -1], east: [1, 0], west: [-1, 0] };
  for (const frame of ring.frames) {
    const [dx, dz] = toward[frame.facing];
    const inside = { x: frame.at.x + dx, y: frame.at.y, z: frame.at.z + dz };
    assert.ok(isInBounds(inside, ring.inner), `${frame.facing} frame faces in`);
  }
  assert.equal(read(STRONGHOLD_SPAWNER), 'minecraft:mob_spawner');
  assert.equal(CAPTURED.stronghold.spawner, 'silverfish');
  assert.equal(MOB_RULES.stronghold, undefined, 'its silverfish come from its own spawner, not a script too');
  assert.deepEqual(stronghold.steps(centre, findExpedition('stronghold'), 1).filter(step => step.op === 'loot').map(step => step.table).sort(),
    ['chests/stronghold_corridor', 'chests/stronghold_library', 'chests/stronghold_library']);
  assert.equal(isRingComplete(Array(12).fill(true)), true);
  assert.equal(isRingComplete([...Array(11).fill(true), false]), false);
  assert.equal(isRingComplete([...Array(11).fill(true), null]), false);
  assert.equal(isRingFrame(ring, ring.frames[3].at), true);
  assert.equal(isRingFrame(ring, ring.inner.min), false);
});

test('mineshaft monsters keep the game\'s rules: dark spots only, never near a player, and slowly', () => {
  const rule = MOB_RULES.mineshaft;
  const dark = { x: 40, y: 40, z: 0 };
  const torchlit = { x: -40, y: 40, z: 0 };
  const light = spot => (spot === torchlit ? 7 : 0);
  assert.deepEqual(openSpots(rule, [dark, torchlit], { lightAt: light }), [dark], 'a torch nearby stops monsters there');
  assert.deepEqual(openSpots(rule, [dark], { lightAt: () => null }), [], 'unknown light: none');
  const near = { x: dark.x + 0.5 + MONSTER_PLAYER_CLEARANCE - 1, y: 41, z: 0.5 };
  const far = { x: dark.x + 0.5 + MONSTER_PLAYER_CLEARANCE, y: 40, z: 0.5 };
  assert.deepEqual(openSpots(rule, [dark], { lightAt: light, players: [near] }), [], 'none within 24 blocks of a player');
  assert.deepEqual(openSpots(rule, [dark], { lightAt: light, players: [far] }), [dark]);
  assert.deepEqual(openSpots(MOB_RULES.monument, [torchlit], { lightAt: light, players: [{ x: 0, y: 40, z: 0 }] }), [torchlit], 'the monument has no light rule');
  assert.ok(rule.cap <= 4);
  const random = createRandom(11);
  let added = 0;
  for (let check = 0; check < 300; check += 1) {
    added += nextMob(rule, [dark], 0, random) ? 1 : 0;
  }
  assert.ok(added > 60 && added < 140, `about one check in three adds a monster (added ${added} of 300)`);
  assert.equal(nextMob(rule, [], 0, random), null, 'no open spot, no monster');
});

test('monument guardians keep 24 blocks from players', async () => {
  const { monument } = await import('./blueprints/copies.js');
  const centre = { x: 0, y: 64, z: 0 };
  const spots = monument.layout(centre).anchors;
  const inHall = monument.at(centre, [727.5, 46, -392.5]);
  const open = openSpots(MOB_RULES.monument, spots, { players: [inHall] });
  assert.ok(open.length > 0 && open.length < spots.length, `the far water still fills (${open.length} of ${spots.length})`);
  assert.equal(MOB_RULES.monument.chance, 1 / 2);
});

test('outpost pillagers come about once a minute, up to three, never right beside a player', async () => {
  const rule = MOB_RULES.pillager_outpost;
  const { pillagerOutpost } = await import('./blueprints/outpost.js');
  const centre = { x: 0, y: 64, z: 0 };
  const spots = pillagerOutpost.layout(centre).anchors;
  assert.equal(rule.cap, 3, 'the captain counts as one of the three');
  assert.equal(rule.maxLight, undefined, 'daylight does not stop them');
  assert.deepEqual(openSpots(rule, spots, { lightAt: () => 15 }), spots, 'no one near: every spot, day or night');
  const atSpot = { x: spots[0].x + 0.5, y: spots[0].y, z: spots[0].z + 0.5 };
  const open = openSpots(rule, spots, { players: [atSpot] });
  assert.ok(!open.includes(spots[0]), 'not where a player stands');
  assert.ok(open.every(spot => Math.hypot(spot.x + 0.5 - atSpot.x, spot.y - atSpot.y, spot.z + 0.5 - atSpot.z) >= 10));
  const onDeck = { x: 0.5, y: 75, z: 0.5 };
  assert.ok(openSpots(rule, spots, { players: [onDeck] }).length > 0, 'they still come round the tower while you hold the deck');
  const random = createRandom(5);
  let added = 0;
  for (let check = 0; check < 600; check += 1) {
    added += nextMob(rule, spots, 0, random) ? 1 : 0;
  }
  assert.ok(added > 60 && added < 140, `about one check in six, one a minute (added ${added} of 600)`);
  assert.equal(nextMob(rule, spots, rule.cap, random), null);
});

test('monsters stop at the cap; trips need solid ground and an open gate', () => {
  const random = createRandom(7);
  const anchors = [{ x: 0, y: 40, z: 0 }];
  assert.equal(MOB_RULES.dungeon, undefined, 'the dungeon has a real spawner instead');
  assert.ok(MOB_RULES.mineshaft.types.includes(nextMob({ ...MOB_RULES.mineshaft, chance: undefined }, anchors, 0, random).type));
  assert.equal(nextMob(MOB_RULES.mineshaft, anchors, MOB_RULES.mineshaft.cap, random), null);
  assert.ok(MOB_RULES.mineshaft.types.includes('minecraft:zombie'), 'the mineshaft brings its own monsters');
  assert.ok(!MOB_RULES.mineshaft.types.includes('minecraft:cave_spider'), 'its cave spiders are the spawner\'s');
  assert.throws(() => checkMayTrip({ onGround: false }), { code: 'not_on_ground' });
  assert.throws(() => checkMayEnter({ active: true, unlocked: false, expedition: findExpedition('camp') }), { code: 'locked' });
  assert.throws(() => checkMayEnter({ active: false, unlocked: true, expedition: findExpedition('camp') }), { code: 'no_island' });
  assert.equal(normalizeReturnPoint({ playerId: 'p', location: { x: 1, y: 2 } }).location, null);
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

test('every expedition stands on one block of locked ground over bedrock', () => {
  const groundish = new Set([...GROUND_BLOCKS, ...LOCKED_GROUND]);
  for (const expedition of EXPEDITIONS) {
    if (expedition.id === 'trial_chamber' || expedition.id === 'trail_ruins') {
      continue; // the same helpers as the others, but too big to play out here; checked below
    }
    if (CAPTURED[expedition.id]) {
      continue; // real ground, many blocks deep; checked below from the capture
    }
    const centre = instanceCentre(1);
    const layout = BLUEPRINTS[expedition.id].layout(centre, 42);
    const world = play(BLUEPRINTS[expedition.id].steps(centre, expedition, 42));
    const dig = new Set((layout.digSpots ?? []).map(spot => `${spot.x},${spot.y},${spot.z}`));
    let ground = 0;
    for (const [cell, id] of world) {
      if (!groundish.has(id)) {
        continue;
      }
      ground += 1;
      const [x, y, z] = cell.split(',').map(Number);
      const ownLock = expedition.lockedBlocks?.includes(id) ?? false; // the mineshaft's stone walls
      assert.ok(LOCKED_GROUND.includes(id) || ownLock, `${expedition.id}: ${id} at ${cell} is ground nobody may keep`);
      if (dig.has(cell)) {
        assert.equal(isLockedGround(expedition, layout, { x, y, z }, id), false, `${expedition.id}: ${cell} is there to be dug`);
        continue;
      }
      assert.equal(isLockedGround(expedition, layout, { x, y, z }, id), true, `${expedition.id}: ${id} at ${cell} is locked`);
      const below = world.get(`${x},${y - 1},${z}`);
      if (!ownLock) {
        assert.ok(!groundish.has(below), `${expedition.id}: ${id} at ${cell} is one block deep (${below} under it)`);
      }
    }
    assert.ok(expedition.id === 'dungeon' || ground > 0, `${expedition.id} has ground to walk on`);
    assert.ok([...world.values()].includes(BEDROCK), `${expedition.id} stands on bedrock`);
  }
  // The copies of the game's own structures: every kind of natural ground in the reading is locked.
  const natural = /^minecraft:(stone|granite|diorite|andesite|tuff|deepslate|gravel|clay|calcite|dripstone_block|dirt|coarse_dirt|grass_block|podzol|sand|red_sand|.*_ore)$/;
  for (const [id, { grid, crop }] of Object.entries(CAPTURED)) {
    const read = readCapture(grid);
    const kinds = new Set();
    for (let x = crop.from[0]; x <= crop.to[0]; x += 1) {
      for (let y = crop.from[1]; y <= crop.to[1]; y += 1) {
        for (let z = crop.from[2]; z <= crop.to[2]; z += 1) {
          kinds.add(read([x, y, z]));
        }
      }
    }
    // The mineshaft's and the ancient city's ore is there to take (their rock is locked).
    const oreFree = ['mineshaft', 'ancient_city'].includes(id);
    const ground = [...kinds].filter(kind => natural.test(kind) && !(oreFree && kind.endsWith('_ore')));
    assert.ok(ground.length > 0, `${id} has real ground`);
    for (const kind of ground) {
      assert.equal(isLockedGround(findExpedition(id), {}, { x: 0, y: 0, z: 0 }, kind), true, `${id}: ${kind} is locked`);
    }
    for (const kind of [...kinds].filter(kind => oreFree && kind.endsWith('_ore'))) {
      assert.equal(isLockedGround(findExpedition(id), {}, { x: 0, y: 0, z: 0 }, kind), false, `${id}: ${kind} can be mined`);
    }
    const steps = BLUEPRINTS[id].steps(instanceCentre(1), findExpedition(id), 42);
    assert.ok(steps.some(step => step.op === 'fill' && step.block === BEDROCK), `${id} stands on bedrock`);
  }
  for (const id of ['trial_chamber', 'trail_ruins']) {
    const steps = BLUEPRINTS[id].steps(instanceCentre(1), findExpedition(id), 42);
    const bedrock = steps.filter(step => step.op === 'replace' && step.block === BEDROCK);
    const ground = steps.filter(step => step.op === 'fill' && GROUND_BLOCKS.includes(step.block));
    const top = Math.max(...ground.map(step => step.to.y));
    const lastGround = steps.lastIndexOf(ground.at(-1));
    assert.ok(steps.indexOf(bedrock[0]) > lastGround, `${id}: bedrock comes after the ground`);
    assert.ok(bedrock.every(step => step.to.y < top), `${id}: the top layer stays`);
    const covered = bedrock.reduce((sum, step) => sum + volume(step), 0);
    const below = ground.filter(step => step.from.y < top).reduce((sum, step) => sum + volume(step), 0);
    assert.equal(covered, below, `${id}: the bedrock pass covers all the ground under the top layer`);
    assert.ok(ground.filter(step => step.from.y === top).every(step => step.block === GRASS && step.to.y === top), `${id}: a top of grass, one block deep`);
  }
});

test('the ground lock: by kind of block, anywhere in a copy, but not the spots to dig', () => {
  const camp = findExpedition('camp');
  const spot = { x: 10, y: 63, z: 10 };
  assert.equal(isLockedGround(camp, {}, spot, GRASS), true);
  assert.equal(isLockedGround(camp, {}, { ...spot, y: 64 }, GRASS), true, 'grass a sticky piston pulled up is still locked');
  for (const id of ['minecraft:farmland', 'minecraft:grass_path', 'minecraft:dirt', 'minecraft:mud', 'minecraft:sand']) {
    assert.equal(isLockedGround(camp, {}, spot, id), true, `${id}: what grass becomes, or beach sand`);
  }
  assert.equal(isLockedGround(camp, {}, spot, 'minecraft:spruce_log'), false, 'the structure is there to take');
  assert.equal(isLockedGround(camp, {}, spot, 'minecraft:cobblestone'), false);
  assert.equal(isLockedGround(camp, { digSpots: [spot] }, { x: 10.7, y: 63.2, z: 10.1 }, 'minecraft:sand'), false, 'a spot to dig');
  assert.equal(isLockedGround(null, {}, spot, GRASS), false, 'outside an expedition');
  assert.equal(isLockedGround({ lockedBlocks: ['minecraft:clay'] }, {}, spot, 'minecraft:clay'), true, 'an expedition may lock more');
});

test('the shipwreck: a real wreck on a warm coral reef, with its sea life, and treasure buried in the sea floor', async () => {
  // Gumdum, 2026-12-07: "make sure all the sea biome stuff is available, coral from warm sea, sea
  // pickles, dolphins, fish, etc".
  const {
    shipwreck, SHIPWRECK_MAP_CHEST, SHIPWRECK_TREASURE_CHEST, BURIED_TREASURE_SPOTS, REEF_SEA_SPOTS, SHIPWRECK_DECK,
  } = await import('./blueprints/copies.js');
  const { SEA_LIFE_RULES } = await import('./expedition-mobs.js');
  const read = readCapture('shipwreck_reef');
  const expedition = findExpedition('shipwreck');
  const key = spot => `${spot.x},${spot.y},${spot.z}`;
  // The reef: every warm-ocean coral, living, as blocks and fans, with sea pickles and seagrass.
  const { from, to } = shipwreck.spec.crop;
  const kinds = new Set();
  for (let x = from[0]; x <= to[0]; x += 2) {
    for (let y = from[1]; y <= to[1]; y += 1) {
      for (let z = from[2]; z <= to[2]; z += 1) {
        kinds.add(read([x, y, z]));
      }
    }
  }
  for (const coral of ['tube', 'brain', 'bubble', 'fire', 'horn']) {
    assert.ok(kinds.has(`minecraft:${coral}_coral_block`), `${coral} coral blocks`);
    assert.ok(kinds.has(`minecraft:${coral}_coral_fan`) || kinds.has(`minecraft:${coral}_coral_wall_fan`), `${coral} coral fans`);
  }
  for (const kind of ['minecraft:sea_pickle', 'minecraft:seagrass']) {
    assert.ok(kinds.has(kind), kind);
  }
  // Its sea life keeps coming in its open water, and drowned in the dark.
  const life = SEA_LIFE_RULES.shipwreck.flatMap(rule => rule.types);
  for (const type of ['minecraft:tropicalfish', 'minecraft:pufferfish', 'minecraft:dolphin', 'minecraft:turtle']) {
    assert.ok(life.includes(type), type);
  }
  assert.ok(SEA_LIFE_RULES.shipwreck.every(rule => rule.anchors === 'seaAnchors'));
  for (const spot of REEF_SEA_SPOTS) {
    assert.equal(read(spot), 'minecraft:water', `${spot} is open water`);
  }
  assert.deepEqual(MOB_RULES.shipwreck.types, ['minecraft:drowned']);
  assert.ok(MOB_RULES.shipwreck.maxLight <= 7 && MOB_RULES.shipwreck.playerClearance === MONSTER_PLAYER_CLEARANCE);
  // The chests: treasure in the hold, the add-on's treasure map in the captain's cabin.
  assert.equal(read(SHIPWRECK_MAP_CHEST), 'minecraft:chest');
  assert.equal(read(SHIPWRECK_TREASURE_CHEST), 'minecraft:chest');
  // Arrival on the deck on the surface.
  for (let x = SHIPWRECK_DECK.from[0]; x <= SHIPWRECK_DECK.to[0]; x += 1) {
    for (let z = SHIPWRECK_DECK.from[2]; z <= SHIPWRECK_DECK.to[2]; z += 1) {
      assert.equal(read([x, 62, z]), 'minecraft:water', 'the deck floats on the sea');
      assert.equal(read([x, 63, z]), 'minecraft:air');
    }
  }
  // The buried treasure: in the stone under one block of the sea floor's sand.
  for (const spot of BURIED_TREASURE_SPOTS) {
    assert.equal(read([spot[0], spot[1] + 1, spot[2]]), 'minecraft:sand', `sand over ${spot}`);
    assert.doesNotMatch(read(spot), /^minecraft:(air|water|sand|seagrass)$/, `${spot} is buried`);
    assert.match(read([spot[0], spot[1] + 2, spot[2]]), /^minecraft:(water|seagrass)$/, `${spot} is under the sea floor`);
  }
  const treasures = new Set();
  for (let seed = 1; seed <= 40; seed += 1) {
    const centre = instanceCentre(seed % 5);
    const layout = shipwreck.layout(centre, seed);
    const steps = shipwreck.steps(centre, expedition, seed);
    const { treasure } = layout;
    treasures.add(`${treasure.x - centre.x},${treasure.z - centre.z}`);
    assert.deepEqual(shipwreck.layout(centre, seed).treasure, treasure, 'the same seed, the same X');
    assert.ok(BURIED_TREASURE_SPOTS.some(spot => key(shipwreck.at(centre, spot)) === key(treasure)));
    assert.ok(steps.some(step => step.op === 'block' && key(step.at) === key(treasure) && step.block === 'minecraft:chest'));
    assert.ok(steps.some(step => step.op === 'loot' && key(step.at) === key(treasure) && step.table === 'chests/buriedtreasure'));
    assert.deepEqual(layout.digSpots, [{ ...treasure, y: treasure.y + 1 }]);
    assert.equal(isLockedGround(expedition, layout, layout.digSpots[0], 'minecraft:sand'), false, 'the sand over it can be dug');
    assert.equal(isLockedGround(expedition, layout, { ...treasure, x: treasure.x + 1, y: treasure.y + 1 }, 'minecraft:sand'), true, 'the rest of the sea floor is locked');
    const tables = new Map(steps.filter(step => step.op === 'loot').map(step => [key(step.at), step.table]));
    assert.equal(tables.get(key(shipwreck.at(centre, SHIPWRECK_TREASURE_CHEST))), 'chests/shipwrecktreasure');
    assert.equal(tables.has(key(shipwreck.at(centre, SHIPWRECK_MAP_CHEST))), false, 'not Bedrock\'s explorer map, which searches a void for treasure');
    const maps = steps.filter(step => step.op === 'item' && step.item === TREASURE_MAP_ITEM);
    assert.equal(maps.length, 1);
    assert.equal(key(maps[0].at), key(shipwreck.at(centre, SHIPWRECK_MAP_CHEST)));
  }
  assert.ok(treasures.size >= 8, `the X moves between copies (${treasures.size} places in 40)`);
});

test('the shipwreck grows kelp: patches on the sea floor in open water, away from the reef, to take home', async () => {
  // Gumdum, 2026-12-09: "add kelp to the shipwreck expedition".
  const {
    shipwreck, KELP_SPOTS, KELP_HEIGHT, BURIED_TREASURE_SPOTS, REEF_SEA_SPOTS, REEF_FLOOR_SPOTS,
  } = await import('./blueprints/copies.js');
  const read = readCapture('shipwreck_reef');
  const expedition = findExpedition('shipwreck');
  const key = spot => `${spot.x},${spot.y},${spot.z}`;
  const { from, to } = shipwreck.spec.crop;
  assert.ok(KELP_SPOTS.length >= 30, 'a kelp forest, not a stalk or two');
  for (const [x, y, z] of KELP_SPOTS) {
    assert.ok(x > from[0] && x < to[0] && z > from[2] && z < to[2], `${x},${z} inside the copy`);
    assert.match(read([x, y - 1, z]), /^minecraft:(sand|gravel|clay|dirt)$/, `${x},${y},${z} stands on the sea floor`);
    for (let dy = 0; dy < KELP_HEIGHT[1] + 2; dy += 1) {
      assert.match(read([x, y + dy, z]), /^minecraft:(water|seagrass)$/, `open water over ${x},${y},${z}`);
    }
    for (const other of [...BURIED_TREASURE_SPOTS, ...REEF_SEA_SPOTS, ...REEF_FLOOR_SPOTS]) {
      assert.ok(Math.abs(other[0] - x) > 2 || Math.abs(other[2] - z) > 2, `${x},${z} clear of ${other}`);
    }
    // No coral, sea pickles, or wreck within three blocks: the reef stays as the game made it.
    for (let dx = -3; dx <= 3; dx += 1) {
      for (let dz = -3; dz <= 3; dz += 1) {
        for (let yy = y; yy <= y + KELP_HEIGHT[1]; yy += 1) {
          assert.match(read([x + dx, yy, z + dz]), /^minecraft:(water|seagrass|sand|gravel|clay|dirt|stone|deepslate|granite|diorite|andesite|tuff)$/, `${x + dx},${yy},${z + dz} by the kelp`);
        }
      }
    }
  }
  const heights = new Set();
  for (let seed = 1; seed <= 20; seed += 1) {
    const centre = instanceCentre(seed % 5);
    const layout = shipwreck.layout(centre, seed);
    const kelp = shipwreck.steps(centre, expedition, seed).filter(step => step.block === 'minecraft:kelp');
    assert.deepEqual(shipwreck.steps(centre, expedition, seed).filter(step => step.block === 'minecraft:kelp'), kelp, 'the same seed, the same kelp');
    assert.ok(kelp.every(step => step.op === 'block' && step.waterlogged === true), 'kept in its water');
    const stalks = new Map();
    for (const step of kelp) {
      const column = `${step.at.x},${step.at.z}`;
      stalks.set(column, [...(stalks.get(column) ?? []), step.at.y]);
    }
    assert.equal(stalks.size, KELP_SPOTS.length);
    for (const [x, y, z] of KELP_SPOTS) {
      const base = shipwreck.at(centre, [x, y, z]);
      const ys = stalks.get(`${base.x},${base.z}`);
      assert.equal(Math.min(...ys), base.y, 'from the sea floor up');
      assert.deepEqual(ys, ys.map((_, i) => base.y + i), 'one unbroken stalk');
      assert.ok(ys.length >= KELP_HEIGHT[0] && ys.length <= KELP_HEIGHT[1]);
      assert.ok(Math.max(...ys) < shipwreck.at(centre, [x, 61, z]).y, 'under the surface');
      heights.add(ys.length);
      assert.equal(isLockedGround(expedition, layout, base, 'minecraft:kelp'), false, 'kelp can be taken');
    }
    assert.ok(!kelp.some(step => key(step.at) === key(layout.treasure)), 'not on the buried treasure');
  }
  assert.ok(heights.size >= 8, `stalks of many heights (${heights.size})`);
});

test('the treasure map counts the blocks to the X', () => {
  const spot = { x: 10, y: 61, z: -5 };
  assert.deepEqual({ ...bearingTo({ x: 4.5, y: 64, z: 2.2 }, spot) }, { north: 7, south: 0, east: 6, west: 0, here: false });
  assert.deepEqual({ ...bearingTo({ x: 12.9, y: 64, z: -9.5 }, spot) }, { north: 0, south: 5, east: 0, west: 2, here: false });
  assert.equal(bearingTo({ x: 10.5, y: 63, z: -4.5 }, spot).here, true);
});

test('the dungeon floats in the void with its spawner in the middle, for a mob farm', async () => {
  const { DUNGEON_SPAWNERS, spawnerStructure } = await import('./blueprints/dungeon.js');
  const centre = instanceCentre(1);
  const mobs = new Set();
  for (let seed = 1; seed <= 40; seed += 1) {
    const steps = BLUEPRINTS.dungeon.steps(centre, findExpedition('dungeon'), seed);
    const spawner = steps.filter(step => step.op === 'structure');
    assert.equal(spawner.length, 1);
    assert.deepEqual(spawner[0].at, { x: centre.x, y: centre.y + 1, z: centre.z });
    mobs.add(spawner[0].name);
  }
  assert.deepEqual([...mobs].sort(), [...new Set(DUNGEON_SPAWNERS)].map(spawnerStructure).sort(), 'every kind turns up');
  const steps = BLUEPRINTS.dungeon.steps(centre, findExpedition('dungeon'), 1);
  assert.equal(steps.filter(step => step.op === 'replace').length, 0, 'no hill, no stairway');
  const world = play(steps);
  const at = (dx, y, dz) => world.get(`${centre.x + dx},${y},${centre.z + dz}`) ?? 'minecraft:air';
  const y = centre.y;
  const layout = BLUEPRINTS.dungeon.layout(centre);
  assert.equal(at(0, y, 12), BEDROCK, 'players arrive on bedrock');
  assert.equal(layout.arrival.y, y + 1);
  assert.equal(at(0, y, 5), BEDROCK, 'a walkway reaches the room');
  assert.equal(at(0, y + 1, 4), 'minecraft:cobblestone', 'players break in through the wall');
  assert.equal(at(0, y, 0), 'minecraft:mossy_cobblestone');
  assert.equal(at(-3, y + 1, 3), 'minecraft:chest');
  assert.equal(at(0, y + 2, 0), 'minecraft:air', 'room to spawn round the spawner');
  for (let below = y - 1; below >= y - 40; below -= 1) {
    assert.equal(at(0, below, 0), 'minecraft:air', `open void under the room at y ${below}`);
  }
  assert.equal(at(5, y + 2, 0), 'minecraft:air', 'open air beside it too');
});

// Reads a capture (infrastructure/packaging/captures/<name>.grid): the block at a generated-world
// spot, as 'minecraft:<type>'.
// A reading's block at [x, y, z]: its id, or with `whole` its id, states, and waterlogging.
function readCapture(name, { whole = false } = {}) {
  const lines = readFileSync(new URL(`../../infrastructure/packaging/captures/${name}.grid`, import.meta.url), 'utf8').split('\n');
  let head;
  const palette = [];
  const runs = [];
  for (const line of lines) {
    const [tag, , ...rest] = line.split(' ');
    if (tag === 'GRID-HEAD') {
      head = JSON.parse(rest.join(' '));
    } else if (tag === 'GRID-PALETTE') {
      palette.push(...JSON.parse(rest.slice(1).join(' ')));
    } else if (tag === 'GRID-RUNS') {
      runs.push(...JSON.parse(rest.slice(1).join(' ')));
    }
  }
  const indices = [];
  for (let i = 0; i < runs.length; i += 2) {
    for (let n = 0; n < runs[i + 1]; n += 1) {
      indices.push(runs[i]);
    }
  }
  const [x1, y1, z1] = head.from;
  const [x2, y2, z2] = head.to;
  const sy = y2 - y1 + 1;
  const sz = z2 - z1 + 1;
  return ([x, y, z]) => {
    const key = palette[indices[((Math.floor(x) - x1) * sy + (Math.floor(y) - y1)) * sz + (Math.floor(z) - z1)]];
    return whole ? key : key.split('|')[0];
  };
}

test('the pillager outpost is a real plains outpost, read from the game, with its captain, allay, and golem', async () => {
  const outpost = await import('./blueprints/outpost.js');
  const { pillagerOutpost, CAPTAIN_EVENT, OUTPOST_STRUCTURE, CHEST, CAPTAIN, ALLAY, GOLEM, PILLAGER_SPOTS, CROP, fromCapture, cropBox } = outpost;
  const centre = instanceCentre(2);
  const steps = pillagerOutpost.steps(centre, findExpedition('pillager_outpost'), 42);
  const placed = steps.filter(step => step.op === 'structure');
  assert.deepEqual(placed, [{ op: 'structure', at: fromCapture(centre, CROP.from), name: OUTPOST_STRUCTURE }]);
  assert.equal(steps[0].block, BEDROCK, 'bedrock under the reading first');
  assert.equal(steps[0].from.y, cropBox(centre).min.y - 1);
  const box = cropBox(centre);
  assert.ok(box.max.x - box.min.x < 144 && box.max.y <= 127 && box.min.y >= 1, 'inside the copy\'s square');
  assert.deepEqual(steps.find(step => step.op === 'loot'), { op: 'loot', at: fromCapture(centre, CHEST), table: 'chests/pillager_outpost' });
  const mobs = steps.filter(step => step.op === 'mob');
  assert.deepEqual(mobs.map(step => [step.type, step.event]), [['minecraft:allay', undefined], ['minecraft:iron_golem', undefined], ['minecraft:pillager', CAPTAIN_EVENT]]);
  assert.ok(steps.indexOf(mobs[0]) > steps.findLastIndex(step => step.op !== 'mob'), 'mobs come after their ground and cages');
  const read = readCapture('outpost_plains');
  assert.equal(read(CHEST), 'minecraft:chest');
  for (const spot of [CAPTAIN, ALLAY, GOLEM]) {
    assert.equal(read(spot), 'minecraft:air', `room to stand at ${spot}`);
    assert.notEqual(read([spot[0], spot[1] - 1, spot[2]]), 'minecraft:air', `a floor under ${spot}`);
  }
  const plants = /air|grass$|_grass|tulip|dandelion|poppy|daisy|bluet|cornflower|bush|fern/;
  for (const spot of PILLAGER_SPOTS) {
    assert.match(read(spot), plants, `pillagers appear in the open at ${spot}`);
    assert.equal(read([spot[0], spot[1] - 1, spot[2]]), 'minecraft:grass_block', 'on the grass');
  }
  const layout = pillagerOutpost.layout(centre);
  const toCapture = at => [at.x - centre.x + outpost.CAPTURE.x, at.y - centre.y + outpost.CAPTURE.y, at.z - centre.z + outpost.CAPTURE.z];
  assert.equal(read(toCapture({ ...layout.arrival, y: layout.arrival.y - 1 })), 'minecraft:grass_block', 'players arrive on the grass');
  for (const cell of layout.exitPad) {
    assert.equal(read(toCapture(cell)), 'minecraft:grass_block', 'the exit arch stands on the grass');
  }
  assert.equal(MOB_RULES.pillager_outpost.types[0], 'minecraft:pillager');
  assert.equal(findExpedition('pillager_outpost').unlock.tier, 'builder');
  assert.equal(removesSpawnedMob(findExpedition('pillager_outpost'), { isMob: true, isMonster: true, ours: false, cause: 'Spawned' }), true, 'wild pillagers are removed');
});

test('the village: a random layout every copy, with every building, bed, field, and villager', async () => {
  const {
    village, villagePlan, villagerSpot, BUILDINGS, BED_DIRECTION, STAIR_DIRECTION, VILLAGER_TYPE, VILLAGER_EVENT, jobEvent, FIELD_COUNT, PEN, AREA,
  } = await import('./blueprints/village.js');
  const centre = instanceCentre(3);
  const base = { ...centre, y: 63 };
  const key = at => `${at.x},${at.y},${at.z}`;
  const toward = { [BED_DIRECTION.south]: [0, 1], [BED_DIRECTION.west]: [-1, 0], [BED_DIRECTION.north]: [0, -1], [BED_DIRECTION.east]: [1, 0] };
  const layouts = new Set();
  for (const seed of [1, 2, 3, 7, 42, 99, 1234, 5555]) {
    const plan = villagePlan(seed);
    layouts.add(JSON.stringify(plan.buildings.map(b => [b.x, b.z, b.facing])));
    const steps = village.steps(centre, findExpedition('village'), seed);
    const world = play(steps);
    assert.deepEqual(plan.buildings.map(b => b.job).sort(), BUILDINGS.map(b => b.job).sort(), `${seed}: every job has its building`);
    // Each bed: a foot, then its head one block the way `direction` points.
    const beds = steps.filter(step => step.block === 'minecraft:bed');
    const feet = beds.filter(step => !step.states.head_piece_bit);
    assert.equal(feet.length, BUILDINGS.reduce((sum, b) => sum + b.beds, 0));
    assert.ok(feet.length > BUILDINGS.length, 'more beds than villagers: room to breed');
    for (const foot of feet) {
      const [dx, dz] = toward[foot.states.direction];
      const head = beds.find(step => step.states.head_piece_bit && step.at.x === foot.at.x + dx && step.at.z === foot.at.z + dz && step.at.y === foot.at.y);
      assert.ok(head, `${seed}: the bed at ${key(foot.at)} has its head where its direction points`);
      assert.equal(world.get(key(foot.at)), 'minecraft:bed');
      assert.equal(world.get(key(head.at)), 'minecraft:bed');
    }
    const villagers = steps.filter(step => step.op === 'mob' && step.type === VILLAGER_TYPE);
    assert.equal(villagers.length, BUILDINGS.length, 'a villager for each building');
    assert.ok(villagers.every(step => step.event === VILLAGER_EVENT), 'spawned unemployed');
    for (const [index, building] of plan.buildings.entries()) {
      assert.equal(villagers[index].then, jobEvent(building.job), 'then given the building\'s job');
      const spot = villagerSpot(base, building);
      assert.equal(world.get(key(spot)) ?? 'minecraft:air', 'minecraft:air', `${seed}: the ${building.job} starts in open air`);
      assert.equal(world.get(key({ ...spot, y: spot.y + 1 })) ?? 'minecraft:air', 'minecraft:air', 'with head room');
      assert.equal(world.get(key({ ...spot, y: spot.y - 1 })), 'minecraft:cobblestone', 'on a house floor');
      assert.ok(steps.some(step => step.block === building.station), `a ${building.station}`);
      // A roof over the villager: something solid above the room.
      let roofed = false;
      for (let y = spot.y + 2; y <= spot.y + 8 && !roofed; y += 1) {
        roofed = Boolean(world.get(key({ ...spot, y })));
      }
      assert.ok(roofed, `${seed}: the ${building.job}'s house has a roof`);
    }
    const stairs = steps.filter(step => step.block?.endsWith('_stairs'));
    assert.ok(stairs.length > 0 && stairs.every(step => Object.values(STAIR_DIRECTION).includes(step.states.weirdo_direction)), 'pitched roofs of stairs');
    assert.ok(steps.filter(step => step.block === 'minecraft:bookshelf').length >= 3, 'a library with bookshelves');
    assert.equal(steps.filter(step => step.block === 'minecraft:furnace').length, 2, 'the smithy\'s two furnaces');
    assert.equal(steps.filter(step => step.block === 'minecraft:lava').length, 2, 'and two lava pits');
    assert.ok(steps.some(step => step.op === 'loot' && step.table === 'chests/village/village_weaponsmith'), 'and the weaponsmith\'s chest');
    // The smithy's lava is closed in: every side is solid or more lava.
    for (const lava of steps.filter(step => step.block === 'minecraft:lava')) {
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const next = world.get(key({ x: lava.at.x + dx, y: lava.at.y, z: lava.at.z + dz }));
        assert.ok(next && next !== 'minecraft:water', `${seed}: lava at ${key(lava.at)} cannot spill`);
      }
    }
    // Fields: every farmland block is wet, within four of a water trench, with a crop on it.
    assert.ok(plan.fields.length >= FIELD_COUNT.min);
    const water = new Set(steps.filter(step => step.block === 'minecraft:water' && step.op === 'block' && step.at.y === 63).map(step => key(step.at)));
    const plots = steps.filter(step => step.block === 'minecraft:farmland');
    assert.ok(plots.length >= 2 * 9 * 7);
    for (const plot of plots) {
      assert.equal(plot.states.moisturized_amount, 7);
      assert.ok([...water].some(cell => {
        const [x, , z] = cell.split(',').map(Number);
        return Math.abs(x - plot.at.x) <= 4 && Math.abs(z - plot.at.z) <= 4;
      }), `${seed}: farmland at ${key(plot.at)} is near water`);
      assert.ok(world.get(key({ ...plot.at, y: 64 }))?.match(/wheat|carrots|potatoes|beetroot/), 'a crop on the farmland');
    }
    // Nothing the plan placed is outside the area or overlapping another.
    for (const b of plan.buildings) {
      const spot = villagerSpot({ x: 0, y: 0, z: 0 }, b);
      assert.ok(spot.x >= AREA.min && spot.x <= AREA.max && spot.z >= AREA.min && spot.z <= AREA.max);
    }
    // The fountain, the bell, the pen and its animals, the golem.
    assert.equal(world.get(key({ x: centre.x, y: 67, z: centre.z })), 'minecraft:water', 'the fountain spills from its top');
    assert.ok(steps.some(step => step.block === 'minecraft:bell'));
    assert.ok(steps.some(step => step.block === 'minecraft:fence_gate'));
    assert.equal(steps.filter(step => step.op === 'mob' && step.type === plan.pen.animal).length, PEN.animals);
    assert.ok(steps.some(step => step.op === 'mob' && step.type === 'minecraft:iron_golem'));
    // The fence round the edge is unbroken: villagers cannot wander into the void.
    for (let d = -32; d <= 31; d += 1) {
      for (const [dx, dz] of [[d, -32], [d, 31], [-32, d], [31, d]]) {
        assert.equal(world.get(`${centre.x + dx},64,${centre.z + dz}`), 'minecraft:oak_fence', `fence at ${dx}, ${dz}`);
      }
    }
    // The arrival and the exit stay clear.
    const layout = village.layout(centre);
    const arrival = { x: Math.floor(layout.arrival.x), y: layout.arrival.y, z: Math.floor(layout.arrival.z) };
    assert.equal(world.get(key(arrival)) ?? 'minecraft:air', 'minecraft:air', 'nothing on the arrival');
  }
  assert.ok(layouts.size >= 7, 'copies differ');
  // Many seeds all fit.
  for (let seed = 0; seed < 200; seed += 1) {
    assert.equal(villagePlan(seed).buildings.length, BUILDINGS.length);
  }
  const vill = findExpedition('village');
  assert.equal(vill.unlock.tier, 'settler');
  assert.equal(removesSpawnedMob(vill, { isMob: true, isMonster: false, ours: false, cause: 'Spawned', typeId: 'minecraft:iron_golem' }), false, 'golems stay: an iron farm works');
  assert.equal(removesSpawnedMob(vill, { isMob: true, isMonster: true, ours: false, cause: 'Spawned', typeId: 'minecraft:zombie' }), false, 'monsters spawn in the dark as normal');
  assert.equal(removesSpawnedMob(vill, { isMob: true, isMonster: false, ours: false, cause: 'Spawned', typeId: 'minecraft:bat' }), true, 'wild animals do not');
  assert.ok(vill.takesVillagersHome);
  const layout = village.layout(centre);
  for (const id of ['minecraft:farmland', 'minecraft:dirt', GRASS, 'minecraft:grass_path']) {
    assert.equal(isLockedGround(vill, layout, { x: centre.x, y: 63, z: centre.z }, id), true, `${id} stays: no dirt mine`);
  }
});

test('villagers home: two at a time, 64 emeralds, 1 diamond, and 10 levels each, to a real spawn point', async () => {
  const trips = await import('./villager-trips.js');
  const two = trips.fareFor(2);
  assert.deepEqual(two.items.map(line => [line.item, line.count]), [['minecraft:emerald', 128], ['minecraft:diamond', 2]]);
  assert.equal(two.levels, 20);
  assert.equal(trips.fareText(trips.fareFor(1)), '64 emeralds, 1 diamond, and 10 levels');
  assert.equal(trips.shortOf(two, { counts: { 'minecraft:emerald': 128, 'minecraft:diamond': 2 }, level: 20 }), null);
  assert.deepEqual(trips.shortOf(two, { counts: { 'minecraft:emerald': 100 }, level: 25 }), { items: [{ item: 'minecraft:emerald', count: 28 }, { item: 'minecraft:diamond', count: 2 }], levels: 0 });
  assert.throws(() => trips.checkCanPay(trips.fareFor(1), { counts: { 'minecraft:emerald': 64, 'minecraft:diamond': 1 }, level: 9 }), { code: 'cannot_pay', message: 'You need 1 level more.' });
  assert.throws(() => trips.checkVillagerCount(0), { code: 'no_villagers' });
  assert.throws(() => trips.checkVillagerCount(3), { code: 'too_many_villagers' });
  assert.doesNotThrow(() => trips.checkVillagerCount(2));
  const nowhere = () => false;
  assert.deepEqual(trips.villagerLanding({ location: { x: 10.2, y: 70, z: -5.7 }, dimensionId: 'minecraft:overworld' }, nowhere), { x: 10.5, y: 70.6, z: -5.5 });
  assert.throws(() => trips.villagerLanding(null, nowhere), { code: 'no_spawn' });
  assert.throws(() => trips.villagerLanding({ location: { x: 0, y: 70, z: 0 }, dimensionId: 'minecraft:nether' }, nowhere), { code: 'bad_spawn' });
  assert.throws(() => trips.villagerLanding({ location: { x: 0, y: 70, z: 0 }, dimensionId: 'minecraft:overworld' }, () => true), { code: 'bad_spawn' });
  const box = trips.villagerPadBox([{ x: -1, y: 63, z: 16 }, { x: 0, y: 63, z: 16 }, { x: 1, y: 63, z: 16 }]);
  assert.deepEqual(box, { min: { x: -2, y: 64, z: 15 }, max: { x: 2, y: 66, z: 17 } });
  assert.ok(trips.isVillager('minecraft:villager_v2') && !trips.isVillager('minecraft:zombie_villager_v2'));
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
  for (const id of ['ruined_portal', 'amethyst_geode', 'camp', 'trail_ruins']) {
    const expedition = findExpedition(id);
    assert.equal(removesSpawnedMob(expedition, wild({ isMonster: true })), true, `${id}: a wild zombie`);
    assert.equal(removesSpawnedMob(expedition, wild()), true, `${id}: a wild cow or bat`);
  }
  const portal = findExpedition('ruined_portal');
  assert.equal(removesSpawnedMob(portal, wild({ isMonster: true, ours: true })), false, 'the expedition\'s own monsters');
  assert.equal(removesSpawnedMob(portal, wild({ cause: 'Born' })), false, 'bred by players');
  assert.equal(removesSpawnedMob(portal, wild({ cause: 'Loaded' })), false, 'already there');
  assert.equal(removesSpawnedMob(portal, wild({ isMob: false })), false, 'items, arrows, armour stands');
  for (const id of ['trial_chamber', 'dungeon', 'stronghold', 'mineshaft']) {
    const spawners = findExpedition(id);
    assert.equal(removesSpawnedMob(spawners, wild({ isMonster: true })), false, `${id}: spawner monsters stay`);
    assert.equal(removesSpawnedMob(spawners, wild()), true, `${id}: but no animals or bats`);
  }
  assert.equal(removesSpawnedMob(null, wild()), false, 'outside expeditions');
});

test('the amethyst geode: hollow, in three shells, budding amethyst with full clusters, and a way in', async () => {
  const { GEODE, BUDDING_AMETHYST, AMETHYST_CLUSTER } = await import('./blueprints/underground.js');
  const centre = instanceCentre(1);
  const steps = BLUEPRINTS.amethyst_geode.steps(centre, findExpedition('amethyst_geode'), 42);
  const world = play(steps);
  const middle = { x: centre.x + GEODE.at.dx, y: centre.y + GEODE.at.dy, z: centre.z + GEODE.at.dz };
  const at = (dx, dy, dz) => world.get(`${middle.x + dx},${middle.y + dy},${middle.z + dz}`) ?? 'minecraft:air';
  assert.equal(at(0, 0, 0), 'minecraft:air', 'hollow in the middle');
  for (const [dx, dy, dz] of [[0, 6, 0], [-6, 0, 0], [0, 0, 6], [0, -6, 0]]) {
    assert.equal(at(dx, dy, dz), 'minecraft:smooth_basalt', `basalt outside at ${dx},${dy},${dz}`);
    assert.equal(at(dx * 5 / 6, dy * 5 / 6, dz * 5 / 6), 'minecraft:calcite', 'calcite under it');
  }
  assert.equal(at(-1, -4, -1), 'minecraft:amethyst_block', 'amethyst lines the hollow');
  const clusters = steps.filter(step => step.block === AMETHYST_CLUSTER);
  assert.ok(GEODE.budding.length >= 5 && clusters.length === GEODE.budding.length, 'several budding amethysts, each with a cluster');
  for (const { at: [dx, dy, dz] } of GEODE.budding) {
    assert.equal(at(dx, dy, dz), BUDDING_AMETHYST, `budding amethyst at ${dx},${dy},${dz}`);
  }
  for (const cluster of clusters) {
    const face = cluster.states['minecraft:block_face'];
    const back = { up: [0, -1, 0], down: [0, 1, 0], east: [-1, 0, 0], west: [1, 0, 0], south: [0, 0, -1], north: [0, 0, 1] }[face];
    assert.ok(back, `a cluster faces ${face}`);
    const { x, y, z } = cluster.at;
    assert.equal(world.get(`${x},${y},${z}`), AMETHYST_CLUSTER, 'the cluster is still there at the end');
    assert.equal(world.get(`${x + back[0]},${y + back[1]},${z + back[2]}`), BUDDING_AMETHYST, 'and grows on a budding amethyst');
  }
  // Walk the tunnel floor from the bottom of the stairs into the hollow: always two blocks of air
  // over something to stand on.
  const hill = 20;
  for (let x = centre.x + hill - 1 - 16; x >= middle.x + 3; x -= 1) {
    const feet = middle.y - 1;
    assert.equal(world.get(`${x},${feet},${centre.z}`) ?? 'minecraft:air', 'minecraft:air', `room for feet at x ${x}`);
    assert.equal(world.get(`${x},${feet + 1},${centre.z}`) ?? 'minecraft:air', 'minecraft:air', `room for a head at x ${x}`);
    assert.notEqual(world.get(`${x},${feet - 1},${centre.z}`) ?? 'minecraft:air', 'minecraft:air', `ground under x ${x}`);
  }
  assert.equal(at(3, -1, 0), 'minecraft:air', 'the door opens into the hollow');
});

test('wandering traders and their llamas are turned away from every expedition, whatever brought them', async () => {
  const { UNINVITED_VISITORS, isUninvitedVisitor } = await import('./expedition-catalog.js');
  assert.deepEqual([...UNINVITED_VISITORS].sort(), ['minecraft:trader_llama', 'minecraft:wandering_trader']);
  for (const expedition of EXPEDITIONS) {
    for (const typeId of UNINVITED_VISITORS) {
      for (const cause of ['Spawned', 'Event', 'Loaded', 'Born', 'Present']) {
        assert.equal(removesSpawnedMob(expedition, { isMob: true, isMonster: false, ours: false, cause, typeId }), true, `${expedition.id}: ${typeId} (${cause})`);
      }
      assert.equal(removesSpawnedMob(expedition, { isMob: false, isMonster: false, ours: false, cause: 'Event', typeId }), true, `${expedition.id}: whatever its families say`);
    }
  }
  assert.equal(isUninvitedVisitor({ typeId: 'minecraft:wandering_trader', ours: true }), false, 'one an expedition placed itself would stay');
  assert.equal(removesSpawnedMob(null, { isMob: true, ours: false, cause: 'Event', typeId: 'minecraft:wandering_trader' }), false, 'outside expeditions traders are vanilla');
  assert.equal(removesSpawnedMob(findExpedition('village'), { isMob: true, ours: false, cause: 'Loaded', typeId: 'minecraft:villager_v2' }), false, 'villagers are not visitors');
});

test('every copy of the game\'s own structures: its reading, chests, mobs, arrival, and exit all where they should be', async () => {
  const { BLUEPRINTS } = await import('./blueprints/index.js');
  const { captureTiles, CAPTURE_TILE } = await import('./blueprints/captured.js');
  const copies = Object.entries(BLUEPRINTS).filter(([, blueprint]) => blueprint.spec);
  assert.ok(copies.length >= 5, 'the copies');
  const open = /^minecraft:(air|water|short_grass|tall_grass|fern|.*_flower|dandelion|poppy|.*tulip|oxeye_daisy|azure_bluet|cornflower|wildflowers|leaf_litter|snow_layer|seagrass|deadbush|bush|sculk_vein)$/;
  const fluid = /^minecraft:(air|water|lava|flowing_water)$/;
  const containers = /^minecraft:(chest|trapped_chest|barrel|dispenser|brewing_stand)$/;
  for (const [id, blueprint] of copies) {
    const { spec } = blueprint;
    const expedition = findExpedition(id);
    const captured = CAPTURED[id];
    assert.ok(captured, `${id} is in captures.json`);
    assert.deepEqual([spec.crop.from, spec.crop.to], [captured.crop.from, captured.crop.to], `${id}: the same crop as the generator's`);
    assert.equal(spec.name, id, `${id}: its structure files are named for it`);
    assert.ok(expedition.design > 1, `${id} is a copied design`);
    const read = readCapture(captured.grid);
    const inCrop = ([x, y, z]) => [x, y, z].every((value, axis) => value >= spec.crop.from[axis] && value <= spec.crop.to[axis]);
    for (const { at, table } of spec.containers ?? []) {
      assert.match(read(at), containers, `${id}: ${table} goes in a container at ${at}`);
    }
    for (const entry of spec.items ?? []) {
      assert.match(read(entry.at), containers, `${id}: ${entry.item} goes in a container at ${entry.at}`);
    }
    for (const entry of spec.mobs ?? []) {
      assert.ok(inCrop(entry.at), `${id}: ${entry.type} inside the copy`);
      // A mob standing on a carpet is in the carpet's block (the mansion's illagers).
      assert.match(read(entry.at), /^minecraft:(air|water|lava|flowing_water|.*_carpet)$/, `${id}: room for ${entry.type} at ${entry.at}`);
    }
    for (const [key, spots] of Object.entries(spec.spots ?? {})) {
      for (const spot of spots) {
        assert.ok(inCrop(spot), `${id}: ${key} ${spot} inside the copy`);
        assert.ok(fluid.test(read(spot)) || read(spot) === 'minecraft:rail', `${id}: ${key} ${spot} is open`);
      }
    }
    for (const { at } of spec.carts ?? []) {
      assert.ok(inCrop(at), `${id}: a cart inside the copy`);
      assert.equal(read(at), 'minecraft:rail', `${id}: the cart at ${at} is on a rail`);
    }
    // Arrival: room to stand, on something solid, unless a deck of ours is built there.
    const centre = instanceCentre(3);
    const steps = blueprint.steps(centre, expedition, 42);
    const ours = new Set();
    for (const step of steps.filter(entry => entry.op === 'fill' && entry.block !== 'minecraft:bedrock' && entry.block !== 'minecraft:barrier')) {
      for (let x = step.from.x; x <= step.to.x; x += 1) {
        for (let z = step.from.z; z <= step.to.z; z += 1) {
          ours.add(`${x},${step.from.y},${z}`);
        }
      }
    }
    const toCapture = at => [at.x - centre.x + spec.capture[0], at.y - centre.y + spec.capture[1], at.z - centre.z + spec.capture[2]];
    const layout = blueprint.layout(centre, 42);
    const feet = toCapture({ x: Math.floor(layout.arrival.x), y: layout.arrival.y, z: Math.floor(layout.arrival.z) });
    assert.match(read(feet), open, `${id}: room to arrive`);
    assert.match(read([feet[0], feet[1] + 1, feet[2]]), open, `${id}: headroom on arrival`);
    const floor = { x: Math.floor(layout.arrival.x), y: layout.arrival.y - 1, z: Math.floor(layout.arrival.z) };
    assert.ok(ours.has(`${floor.x},${floor.y},${floor.z}`) || !fluid.test(read(toCapture(floor))), `${id}: arrive on solid ground, not ${read(toCapture(floor))}`);
    for (const cell of layout.exitPad) {
      assert.ok(ours.has(`${cell.x},${cell.y},${cell.z}`) || !open.test(read(toCapture(cell))), `${id}: the exit pad stands on the ground at ${toCapture(cell)}`);
      assert.match(read([...toCapture(cell)].map((value, axis) => value + (axis === 1 ? 1 : 0))), open, `${id}: nothing built over the exit pad`);
    }
    // The structure files tile the crop, and nothing of it is outside the square.
    const tiles = captureTiles(id, spec.crop);
    assert.deepEqual(steps.filter(step => step.op === 'structure').map(step => step.name), tiles.map(tile => tile.id));
    const size = [0, 2].map(axis => spec.crop.to[axis] - spec.crop.from[axis] + 1);
    assert.equal(tiles.length, Math.ceil(size[0] / CAPTURE_TILE) * Math.ceil(size[1] / CAPTURE_TILE));
    const box = blueprint.cropBox(centre);
    assert.ok(box.min.y - 1 >= INSTANCE_FLOOR_Y && box.max.y <= INSTANCE_CEILING_Y, `${id}: within the square's heights`);
    // Walls all round (invisible, or bedrock deep underground), so its water stays in and nobody
    // walks off an edge.
    const wall = spec.walls ?? 'minecraft:barrier';
    const walls = steps.filter(step => step.op === 'fill' && step.block === wall && step.from.y >= box.min.y && step.to.y <= box.max.y);
    for (const [axis, value] of [['x', box.min.x - 1], ['x', box.max.x + 1], ['z', box.min.z - 1], ['z', box.max.z + 1]]) {
      const side = walls.filter(step => step.from[axis] === value && step.to[axis] === value);
      assert.equal(side.reduce((sum, step) => sum + step.to.y - step.from.y + 1, 0), box.max.y - box.min.y + 1, `${id}: a wall the whole height at ${axis} ${value}`);
    }
  }
});

test('the igloo, the temples, and the portal fill their containers from the game\'s own loot', async () => {
  const { desertTemple, igloo, jungleTemple, ruinedPortal, JUNGLE_DISPENSERS, IGLOO_PRISONERS } = await import('./blueprints/copies.js');
  const tables = blueprint => blueprint.steps(instanceCentre(1), null, 1).filter(step => step.op === 'loot').map(step => step.table);
  assert.deepEqual(tables(desertTemple), Array(4).fill('chests/desert_pyramid'));
  assert.deepEqual(tables(jungleTemple), Array(2).fill('chests/jungle_temple'));
  assert.deepEqual(tables(ruinedPortal), ['chests/ruined_portal']);
  assert.deepEqual(tables(igloo), ['chests/igloo_chest']);
  assert.deepEqual(jungleTemple.steps(instanceCentre(1), null, 1).filter(step => step.op === 'item').map(step => step.item), JUNGLE_DISPENSERS.map(() => 'minecraft:arrow'));
  assert.deepEqual(IGLOO_PRISONERS.map(entry => entry.type), ['minecraft:villager_v2', 'minecraft:zombie_villager_v2']);
  assert.deepEqual(igloo.steps(instanceCentre(1), null, 1).filter(step => step.op === 'item').map(({ item, slot, data }) => [item, slot, data]), [['minecraft:splash_potion', 1, 34]], 'a splash potion of weakness to cure the zombie villager');
  assert.equal(readCapture('desert_temple')([250, 52, 3962]), 'minecraft:stone_pressure_plate', 'the trap is the real one');
  assert.equal(readCapture('igloo')([-6355, 63, 1355]), 'minecraft:trapdoor', 'the way down to the basement');
  assert.equal(CAPTURED.desert_temple.brush, 'entities/desert_pyramid_brushable_block');
  assert.equal(findExpedition('camp').title, 'Igloo');
});

test('the woodland mansion: its loot chests, the alliums and saplings, its illagers, and its double chests', async () => {
  const { mansion, MANSION_LOOT_CHESTS, MANSION_ILLAGERS } = await import('./blueprints/copies.js');
  const steps = mansion.steps(instanceCentre(1), null, 1);
  assert.deepEqual(steps.filter(step => step.op === 'loot').map(step => step.table), Array(MANSION_LOOT_CHESTS.length).fill('chests/woodland_mansion'));
  const items = steps.filter(step => step.op === 'item');
  assert.equal(items.filter(step => step.item === 'minecraft:allium').reduce((sum, step) => sum + step.amount, 0), 8);
  assert.deepEqual(items.filter(step => step.item === 'minecraft:dark_oak_sapling').map(step => step.amount), [9, 10, 9]);
  assert.equal(new Set(items.map(step => `${step.at.x},${step.at.y},${step.at.z}:${step.slot}`)).size, items.length, 'one stack a slot');
  const mobs = steps.filter(step => step.op === 'mob').map(step => step.type);
  assert.equal(mobs.filter(type => type === 'minecraft:vindicator').length, 10);
  assert.equal(mobs.filter(type => type === 'minecraft:evocation_illager').length, 2);
  assert.equal(MANSION_ILLAGERS.length, 12);
  // Every chest of the reading is a loot chest, the alliums, the saplings, or empty; the double
  // chests are pairs of chests side by side that face the same way.
  const read = readCapture('mansion');
  const pairs = CAPTURED.mansion.chest_pairs;
  assert.equal(pairs.length, 13);
  for (const [lead, other] of pairs) {
    assert.match(read(lead), /^minecraft:chest$/);
    assert.match(read(other), /^minecraft:chest$/);
    assert.equal(Math.abs(lead[0] - other[0]) + Math.abs(lead[2] - other[2]), 1, `${lead} and ${other} side by side`);
  }
  assert.equal(findExpedition('mansion').title, 'Woodland Mansion');
  assert.equal(findExpedition('mansion').unlock.tier, 'master');
});

test('the ancient city: its chests, its shriekers, its portal, a closed roof, and ore to mine in locked rock', async () => {
  const { ancientCity, ANCIENT_CITY_CHESTS, ANCIENT_CITY_PORTAL } = await import('./blueprints/copies.js');
  const city = findExpedition('ancient_city');
  const centre = instanceCentre(1);
  const steps = ancientCity.steps(centre, city, 1);
  assert.deepEqual(steps.filter(step => step.op === 'loot').map(step => step.table), Array(17).fill('chests/ancient_city'));
  const read = readCapture('ancient_city');
  const whole = readCapture('ancient_city', { whole: true });
  const { from, to } = CAPTURED.ancient_city.crop;
  let chests = 0;
  let shriekers = 0;
  let portal = 0;
  // The deep dark round the city (Gumdum, 2026-12-09: "the deep dark should be part of the
  // ancient city, make sure the surrounding area of the ancient city contains sensors, shriekers,
  // deepslate"): counted in the copy as the game made it.
  const deepDark = new Map();
  for (let x = from[0]; x <= to[0]; x += 1) {
    for (let y = from[1]; y <= to[1]; y += 1) {
      for (let z = from[2]; z <= to[2]; z += 1) {
        const id = read([x, y, z]);
        if (/^minecraft:(sculk.*|deepslate)$/.test(id)) {
          deepDark.set(id, (deepDark.get(id) ?? 0) + 1);
        }
        if (id === 'minecraft:chest') {
          chests += 1;
          assert.ok(ANCIENT_CITY_CHESTS.some(at => at.join() === [x, y, z].join()), `the chest at ${[x, y, z]} gets the city's loot`);
        } else if (id === 'minecraft:sculk_shrieker') {
          shriekers += 1;
          assert.equal(JSON.parse(whole([x, y, z]).split('|')[1]).can_summon, true, `the shrieker at ${[x, y, z]} can summon the warden`);
        } else if (id === 'minecraft:reinforced_deepslate') {
          portal += 1;
        }
      }
    }
  }
  assert.equal(chests, 17);
  assert.equal(shriekers, 44);
  assert.equal(deepDark.get('minecraft:sculk_sensor'), 208, 'sculk sensors');
  assert.equal(deepDark.get('minecraft:sculk_catalyst'), 52, 'sculk catalysts');
  assert.ok(deepDark.get('minecraft:sculk') > 25000 && deepDark.get('minecraft:sculk_vein') > 10000, 'sculk and its veins');
  assert.ok(deepDark.get('minecraft:deepslate') > 300000, 'the deepslate the city stands in');
  assert.equal(read(ANCIENT_CITY_PORTAL.from), 'minecraft:reinforced_deepslate');
  assert.equal(read(ANCIENT_CITY_PORTAL.to), 'minecraft:reinforced_deepslate');
  assert.ok(portal >= 50, 'the great portal frame');
  // Deep in the rock: bedrock walls and a bedrock roof over the walls too, so no daylight gets in.
  const box = ancientCity.cropBox(centre);
  const roof = steps.filter(step => step.op === 'fill' && step.block === BEDROCK && step.from.y === box.max.y + 1);
  assert.equal(roof.reduce((sum, step) => sum + volume(step), 0), (box.max.x - box.min.x + 3) * (box.max.z - box.min.z + 3));
  assert.ok(!steps.some(step => step.block === 'minecraft:barrier'));
  // One level of mining, as in the mineshaft: the rock stays, the ore goes.
  assert.equal(isLockedGround(city, {}, box.min, 'minecraft:deepslate'), true);
  assert.equal(isLockedGround(city, {}, box.min, 'minecraft:tuff'), true);
  assert.equal(isLockedGround(city, {}, box.min, 'minecraft:deepslate_diamond_ore'), false);
  assert.equal(isLockedGround(city, {}, box.min, 'minecraft:sculk'), false, "the city's own blocks are there to take");
  // The warden its shriekers summon stays; nothing else wild does.
  assert.equal(removesSpawnedMob(city, { isMob: true, isMonster: true, ours: false, cause: 'Spawned', typeId: 'minecraft:warden' }), false);
  assert.equal(removesSpawnedMob(city, { isMob: true, isMonster: true, ours: false, cause: 'Spawned', typeId: 'minecraft:zombie' }), true);
  assert.equal(city.unlock.tier, 'master');
  assert.equal(GATE_ORDER.filter(id => !findExpedition(id)).length, 0, 'every gate leads somewhere now');
});
