import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';

import { EXPEDITIONS, GATE_ORDER, findExpedition, removesSpawnedMob } from './expedition-catalog.js';
import { progressForRun, isUnlocked, unlockText, signLine } from './expedition-unlocks.js';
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
import { BEDROCK, GRASS, GROUND_BLOCKS, MAX_FILL_BLOCKS, exitArchBounds, isInBounds } from './blueprints/blueprint-kit.js';
import { LOCKED_GROUND, isLockedGround } from './expedition-ground.js';
import { TREASURE_MAP_ITEM, bearingTo } from './treasure-map.js';
import { portalRing } from './blueprints/stronghold.js';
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
  assert.ok(signs.every(step => step.glowing === false), 'plain signs, not glowing (Gumdum: too bright)');
  assert.ok(GATE_ORDER.every(id => !/§/.test(gateSignText(id))), 'plain text: no colour or bold codes');
  assert.equal(gateSignText('dungeon').replace(/§./g, ''), 'Dungeon\nSprout rank');
  assert.equal(gateSignText('stronghold').replace(/§./g, ''), 'Stronghold\nMaster rank');
  assert.equal(gateSignText('pillager_outpost').replace(/§./g, ''), 'Pillager Outpost\nBuilder rank');
  assert.equal(gateSignText('shipwreck').replace(/§./g, ''), 'Shipwreck\nBuilder rank');
  assert.equal(gateSignText('mineshaft').replace(/§./g, ''), 'Mineshaft\nSettler rank');
  assert.equal(gateSignText('desert_temple').replace(/§./g, ''), 'Desert Temple\nBuilder rank');
  assert.equal(gateSignText('jungle_temple').replace(/§./g, ''), 'Jungle Temple\nBuilder rank');
  assert.equal(gateSignText('monument'), 'Ocean Monument\nMaster rank');
  assert.equal(gateSignText('mansion'), 'Mansion\nComing later');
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
  assert.deepEqual(openSpots(MOB_RULES.stronghold, [torchlit], { lightAt: light, players: [{ x: -40, y: 40, z: 0 }] }), [torchlit], 'nor the stronghold, nor any distance there');
  assert.ok(rule.cap <= 4);
  const random = createRandom(11);
  let added = 0;
  for (let check = 0; check < 300; check += 1) {
    added += nextMob(rule, [dark], 0, random) ? 1 : 0;
  }
  assert.ok(added > 60 && added < 140, `about one check in three adds a monster (added ${added} of 300)`);
  assert.equal(nextMob(rule, [], 0, random), null, 'no open spot, no monster');
});

test('monument guardians keep 24 blocks from players; stronghold silverfish come at a spawner\'s pace', async () => {
  const { monument } = await import('./blueprints/monument.js');
  const spots = monument.layout({ x: 0, y: 64, z: 0 }).anchors;
  const inHall = { x: 0.5, y: 46, z: -4.5 };
  const open = openSpots(MOB_RULES.monument, spots, { players: [inHall] });
  assert.ok(open.length > 0 && open.length < spots.length, `the far water still fills (${open.length} of ${spots.length})`);
  assert.equal(MOB_RULES.monument.chance, 1 / 2);
  assert.equal(MOB_RULES.stronghold.chance, 1 / 2);
  assert.equal(MOB_RULES.stronghold.cap, 3);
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
  assert.ok(MOB_RULES.stronghold.types.includes(nextMob(MOB_RULES.stronghold, anchors, 0, random).type));
  assert.equal(nextMob(MOB_RULES.stronghold, anchors, MOB_RULES.stronghold.cap, random), null);
  assert.ok(MOB_RULES.mineshaft.types.includes('minecraft:zombie'), 'the mineshaft brings its own monsters');
  assert.ok(!MOB_RULES.mineshaft.types.includes('minecraft:cave_spider'), 'its cave spiders are the spawner\'s');
  assert.throws(() => checkMayTrip({ onGround: false }), { code: 'not_on_ground' });
  assert.throws(() => checkMayEnter({ active: true, unlocked: false, expedition: findExpedition('camp') }), { code: 'locked' });
  assert.throws(() => checkMayEnter({ active: false, unlocked: true, expedition: findExpedition('camp') }), { code: 'no_island' });
  assert.equal(normalizeReturnPoint({ playerId: 'p', location: { x: 1, y: 2 } }).location, null);
});

test('the ruined portal: locked grass over bedrock, nothing to take but Nether things', async () => {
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
    if (step.block === GRASS) {
      assert.equal(at.y, 63, 'grass only on top, one block deep');
      continue;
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
    const ground = [...kinds].filter(kind => natural.test(kind));
    assert.ok(ground.length > 0, `${id} has real ground`);
    for (const kind of ground) {
      assert.equal(isLockedGround(findExpedition(id), {}, { x: 0, y: 0, z: 0 }, kind), true, `${id}: ${kind} is locked`);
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

test('the shipwreck: a beached ship with three chests, and treasure buried under two sand', async () => {
  const {
    shipwreck, SAND, SHIP, SUPPLY_CHEST, TREASURE_CHEST, MAP_CHEST, TREASURE_DEPTH, TREASURE_REACH, HATCH, hullHalf,
  } = await import('./blueprints/shipwreck.js');
  const expedition = findExpedition('shipwreck');
  assert.equal(expedition.unlock.tier, 'builder');
  assert.equal(expedition.unlock.rule, 'tier_rank');
  const centre = instanceCentre(4);
  const key = at => `${at.x},${at.y},${at.z}`;
  const treasures = new Set();
  for (const seed of [1, 2, 3, 42, 99, 1234]) {
    const layout = shipwreck.layout(centre, seed);
    const steps = shipwreck.steps(centre, expedition, seed);
    const world = play(steps);
    const { treasure } = layout;
    treasures.add(key(treasure));
    assert.deepEqual(shipwreck.layout(centre, seed).treasure, treasure, 'the same seed, the same X');
    // The X: a chest of buried treasure under two sand, bedrock beside and under it.
    assert.equal(world.get(key(treasure)), 'minecraft:chest');
    assert.ok(steps.some(step => step.op === 'loot' && key(step.at) === key(treasure) && step.table === 'chests/buriedtreasure'));
    assert.equal(layout.digSpots.length, TREASURE_DEPTH);
    for (const spot of layout.digSpots) {
      assert.equal(world.get(key(spot)), SAND, 'sand over the treasure');
      assert.equal(isLockedGround(expedition, layout, spot, SAND), false, 'and it can be dug');
    }
    assert.equal(world.get(key({ ...treasure, y: treasure.y - 1 })), BEDROCK, 'bedrock under the chest');
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      assert.equal(world.get(key({ x: treasure.x + dx, y: treasure.y, z: treasure.z + dz })), BEDROCK, 'bedrock beside it');
      assert.equal(world.get(key({ x: treasure.x + dx, y: 63, z: treasure.z + dz })), SAND, 'beach all round the X');
      assert.equal(isLockedGround(expedition, layout, { x: treasure.x + dx, y: 63, z: treasure.z + dz }, SAND), true, 'the rest of the beach is locked');
    }
    const [dx, dz] = [treasure.x - centre.x, treasure.z - centre.z];
    assert.ok(Math.hypot(dx, dz) <= TREASURE_REACH, 'on the beach');
    assert.ok(!(dz >= SHIP.bow - 3 && dz <= SHIP.stern + 3 && Math.abs(dx) <= SHIP.half + 3), 'clear of the ship');
    // The ship: three chests where they belong, the map chest holding the map.
    const at = (cell, dy = 0) => ({ x: centre.x + cell.dx, y: 63 + cell.dy + dy, z: centre.z + cell.dz });
    const tables = new Map(steps.filter(step => step.op === 'loot').map(step => [key(step.at), step.table]));
    assert.equal(tables.get(key(at(SUPPLY_CHEST))), 'chests/shipwrecksupply');
    assert.equal(tables.get(key(at(TREASURE_CHEST))), 'chests/shipwrecktreasure');
    assert.equal(tables.has(key(at(MAP_CHEST))), false, 'not Bedrock\'s explorer map, which searches a void for treasure');
    for (const chest of [SUPPLY_CHEST, TREASURE_CHEST, MAP_CHEST]) {
      assert.equal(world.get(key(at(chest))), 'minecraft:chest');
      assert.ok(!world.get(key(at(chest, 1))) || world.get(key(at(chest, 1))) === 'minecraft:air', 'room to open it');
    }
    const maps = steps.filter(step => step.op === 'item' && step.item === TREASURE_MAP_ITEM);
    assert.equal(maps.length, 1);
    assert.equal(key(maps[0].at), key(at(MAP_CHEST)));
    // The hull sits on bedrock, the hatch ladder hangs on a wall, and the hold has headroom.
    for (let z = SHIP.bow; z <= SHIP.stern; z += 1) {
      for (let x = -hullHalf(z); x <= hullHalf(z); x += 1) {
        assert.equal(world.get(`${centre.x + x},62,${centre.z + z}`), BEDROCK, `the hull at ${x}, ${z} rests on bedrock`);
      }
    }
    for (let dy = 1; dy <= SHIP.deck; dy += 1) {
      assert.equal(world.get(`${centre.x + HATCH.dx},${63 + dy},${centre.z + HATCH.dz}`), 'minecraft:ladder');
      assert.match(world.get(`${centre.x + HATCH.dx + 1},${63 + dy},${centre.z + HATCH.dz}`), /_planks$/, 'the ladder has a wall behind it');
    }
    // Arrival and exit on the sand.
    assert.equal(world.get(`${Math.floor(layout.arrival.x)},63,${Math.floor(layout.arrival.z)}`), SAND);
    assert.ok(layout.exitPad.every(cell => world.get(`${cell.x},62,${cell.z}`) === BEDROCK));
  }
  assert.ok(treasures.size >= 4, 'the X moves from copy to copy');
});

test('the mineshaft: seeded tunnels with rails, carts, ore, and one cave spider spawner', async () => {
  const {
    mineshaft, tunnels, monsterSpots, mineshaftBounds, FLOOR_Y, STONE, HUB, CART_TABLE, MINESHAFT_SPAWNER, ORES, MONSTER_CLEARANCE, SPAWNER_REACH,
  } = await import('./blueprints/mineshaft.js');
  const expedition = findExpedition('mineshaft');
  assert.ok(isLockedGround(expedition, {}, { x: 0, y: 0, z: 0 }, STONE), 'the stone walls are locked');
  assert.ok(!ORES.some(ore => isLockedGround(expedition, {}, { x: 0, y: 0, z: 0 }, ore)), 'the ore is not');
  assert.equal(expedition.unlock.tier, 'settler');
  assert.equal(expedition.unlock.rule, 'tier_rank');
  assert.equal(expedition.wildMobs, 'spawner_monsters', 'the spawner\'s cave spiders stay');
  const centre = instanceCentre(5);
  const area = instanceArea(5);
  const floor = centre.y + FLOOR_Y;
  const key = at => `${at.x},${at.y},${at.z}`;
  const shapes = new Set();
  let carts = 0;
  for (const seed of [1, 2, 3, 42, 99, 1234]) {
    assert.deepEqual(tunnels(seed), tunnels(seed), 'the same seed, the same mine');
    shapes.add(JSON.stringify(tunnels(seed)));
    const layout = mineshaft.layout(centre, seed);
    const steps = mineshaft.steps(centre, expedition, seed);
    const world = play(steps);
    const bounds = mineshaftBounds(centre);
    for (const cell of world.keys()) {
      const [x, y, z] = cell.split(',').map(Number);
      assert.ok(isInBounds({ x, y, z }, bounds), `${cell} is inside the mine`);
      assert.ok(isInBounds({ x, y, z }, area), `${cell} is inside the square`);
    }
    // Arrival in the hub, on dirt; the exit pads on bedrock.
    const arrival = { x: Math.floor(layout.arrival.x), y: layout.arrival.y, z: Math.floor(layout.arrival.z) };
    assert.equal(arrival.y, floor + 1);
    assert.equal(world.get(key(arrival)), 'minecraft:air');
    assert.equal(world.get(key({ ...arrival, y: floor })), STONE);
    assert.ok(layout.exitPad.every(cell => world.get(key(cell)) === 'minecraft:lodestone' && world.get(key({ ...cell, y: floor - 1 })) === BEDROCK));
    // One cave spider spawner, on the dirt of a tunnel.
    const spawners = steps.filter(step => step.op === 'structure');
    assert.equal(spawners.length, 1);
    assert.equal(spawners[0].name, `gumdum_expeditions:spawner_${MINESHAFT_SPAWNER}`);
    assert.equal(spawners[0].at.y, floor + 1);
    assert.equal(world.get(key({ ...spawners[0].at, y: floor })), STONE);
    // Room for its cave spiders: no cobweb at floor level anywhere in the spawner's reach.
    for (let dx = -SPAWNER_REACH; dx <= SPAWNER_REACH; dx += 1) {
      for (let dz = -SPAWNER_REACH; dz <= SPAWNER_REACH; dz += 1) {
        const cell = { x: spawners[0].at.x + dx, y: floor + 1, z: spawners[0].at.z + dz };
        assert.notEqual(world.get(key(cell)), 'minecraft:web', `no web at ${key(cell)}, beside the spawner`);
      }
    }
    // The mine's own monsters appear on the stone floor at the far ends of its tunnels.
    assert.deepEqual(layout.anchors.map(at => ({ x: at.x - centre.x, z: at.z - centre.z })), monsterSpots(seed).map(spot => ({ ...spot })));
    assert.ok(layout.anchors.length >= 2, `monster spots (${layout.anchors.length})`);
    for (const anchor of layout.anchors) {
      assert.equal(anchor.y, floor + 1);
      assert.ok(['minecraft:air', 'minecraft:rail'].includes(world.get(key(anchor))), `${key(anchor)} is open`);
      assert.equal(world.get(key({ ...anchor, y: floor + 2 })), 'minecraft:air', `${key(anchor)} has head room`);
      assert.equal(world.get(key({ ...anchor, y: floor })), STONE);
      assert.ok(Math.abs(anchor.x - centre.x) + Math.abs(anchor.z - centre.z) >= MONSTER_CLEARANCE, 'away from the arrival');
    }
    // Walk the tunnels from the arrival: every cart and the spawner can be reached.
    const blocking = id => !id || id === BEDROCK || id.endsWith('_fence') || id.endsWith('_ore') || id.includes('blackstone') || id.startsWith('gumdum_expeditions:');
    const reached = new Set([key(arrival)]);
    const queue = [arrival];
    while (queue.length) {
      const cell = queue.shift();
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const next = { x: cell.x + dx, y: cell.y, z: cell.z + dz };
        if (!reached.has(key(next)) && !blocking(world.get(key(next)))) {
          reached.add(key(next));
          queue.push(next);
        }
      }
    }
    const cartSteps = steps.filter(step => step.op === 'cart');
    carts += cartSteps.length;
    for (const cart of cartSteps) {
      assert.equal(cart.table, CART_TABLE);
      assert.equal(world.get(key(cart.at)), 'minecraft:rail', 'a cart stands on a rail');
      assert.ok(reached.has(key(cart.at)), `the cart at ${key(cart.at)} can be reached`);
    }
    const nest = spawners[0].at;
    assert.ok([[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dz]) => reached.has(key({ x: nest.x + dx, y: nest.y, z: nest.z + dz }))), 'the spawner can be reached');
    // Rails run the right way, and supports hold the roof.
    for (const step of steps.filter(each => each.block === 'minecraft:rail')) {
      assert.ok([0, 1].includes(step.states.rail_direction));
    }
    assert.ok(steps.some(step => step.block === 'minecraft:oak_fence'), 'supports');
    // A torch's torch_facing_direction names the side its wall is on (Bedrock drops it otherwise).
    const toward = { north: [0, -1], south: [0, 1], east: [1, 0], west: [-1, 0] };
    for (const torch of steps.filter(each => each.block === 'minecraft:torch')) {
      const [dx, dz] = toward[torch.states.torch_facing_direction];
      const wall = world.get(key({ x: torch.at.x + dx, y: torch.at.y, z: torch.at.z + dz }));
      assert.ok(wall === STONE || ORES.includes(wall), `the torch at ${key(torch.at)} hangs on rock (${wall})`);
    }
    // Stone walls and ceilings, with bedrock behind (Gumdum, 2026-12-06): no open cell of the mine
    // touches bedrock at its sides or above, and every stone block is buried in the mine.
    const sides = [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0]];
    for (const [cell, id] of world) {
      const [x, y, z] = cell.split(',').map(Number);
      if (id === 'minecraft:air' && y > floor) {
        for (const [dx, dy, dz] of sides) {
          assert.notEqual(world.get(key({ x: x + dx, y: y + dy, z: z + dz })), BEDROCK, `${cell} sees bedrock`);
        }
      }
      if (id === STONE) {
        for (const [dx, dy, dz] of [...sides, [0, -1, 0]]) {
          assert.ok(world.has(key({ x: x + dx, y: y + dy, z: z + dz })), `the stone at ${cell} is covered`);
        }
      }
    }
    // Ore only in rock that faces a tunnel, never in the hub.
    const ores = steps.filter(step => step.op === 'block' && ORES.includes(step.block));
    assert.ok(ores.length >= 30, `ore in the walls (${ores.length})`);
    for (const ore of ores) {
      const faces = [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, -1, 0]].some(([dx, dy, dz]) => {
        const id = world.get(key({ x: ore.at.x + dx, y: ore.at.y + dy, z: ore.at.z + dz }));
        return id && id !== BEDROCK && id !== STONE && !ORES.includes(id);
      });
      assert.ok(faces, `the ore at ${key(ore.at)} shows in a tunnel`);
      assert.ok(Math.abs(ore.at.x - centre.x) > HUB.half + 1 || Math.abs(ore.at.z - centre.z) > HUB.half + 1, 'not in the hub');
    }
  }
  assert.equal(shapes.size, 6, 'every seed digs a different mine');
  assert.ok(carts >= 6, `chest minecarts turn up (${carts})`);
});

test('the desert temple: a hidden chamber of four chests, and the shaft lands on the trap', async () => {
  const {
    desertTemple, trapCells, GROUND, SAND, BLUE, PLATE, TNT, CHAMBER, CHESTS, CHEST_TABLE, TEMPLE,
  } = await import('./blueprints/desert-temple.js');
  const expedition = findExpedition('desert_temple');
  assert.equal(expedition.unlock.tier, 'builder');
  assert.equal(expedition.unlock.rule, 'tier_rank');
  const centre = instanceCentre(6);
  const key = at => `${at.x},${at.y},${at.z}`;
  const shapes = new Set();
  for (const seed of [1, 42, 99]) {
    const layout = desertTemple.layout(centre, seed);
    const steps = desertTemple.steps(centre, expedition, seed);
    const world = play(steps);
    shapes.add(JSON.stringify(steps));
    const at = (dx, dy, dz) => key({ x: centre.x + dx, y: GROUND + dy, z: centre.z + dz });
    // Blue terracotta in the hall floor, the shaft under it straight down to the plate.
    assert.equal(world.get(at(0, 0, 0)), BLUE);
    assert.equal(world.get(at(0, 1, 0)), 'minecraft:air', 'nothing stands on the blue terracotta');
    const top = CHAMBER.floor + CHAMBER.height + 1;
    for (let dy = -1; dy >= CHAMBER.floor + 2; dy -= 1) {
      assert.equal(world.get(at(0, dy, 0)), 'minecraft:air', `the shaft is open at ${dy}`);
    }
    for (let dy = -1; dy > top; dy -= 1) {
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        assert.equal(world.get(at(dx, dy, dz)), 'minecraft:sandstone', 'sandstone round the shaft');
      }
    }
    // The trap: the plate under the shaft, nine TNT under the floor below it.
    const trap = trapCells(centre);
    assert.equal(world.get(key(trap.plate)), PLATE);
    assert.equal(key(trap.plate), at(0, CHAMBER.floor + 1, 0));
    assert.equal(trap.tnt.length, 9);
    assert.ok(trap.tnt.every(cell => world.get(key(cell)) === TNT));
    assert.ok(trap.tnt.some(cell => key(cell) === at(0, CHAMBER.floor - 1, 0)), 'TNT right under the plate\'s block');
    assert.equal(world.get(at(0, CHAMBER.floor, 0)), 'minecraft:cut_sandstone', 'the plate stands on the floor');
    assert.ok(trap.tnt.every(cell => world.get(key({ ...cell, y: cell.y - 1 })) === BEDROCK), 'bedrock under the TNT');
    // Four chests of desert pyramid loot with room to open them.
    const tables = new Map(steps.filter(step => step.op === 'loot').map(step => [key(step.at), step.table]));
    assert.equal(tables.size, 4);
    for (const [dx, dz] of CHESTS) {
      assert.equal(world.get(at(dx, CHAMBER.floor + 1, dz)), 'minecraft:chest');
      assert.equal(tables.get(at(dx, CHAMBER.floor + 1, dz)), CHEST_TABLE);
      assert.equal(world.get(at(dx, CHAMBER.floor + 2, dz)), 'minecraft:air');
    }
    // The chamber is sealed: sandstone, then bedrock, all round it.
    for (const [dx, dz] of [[CHAMBER.half + 2, 0], [-(CHAMBER.half + 2), 0], [0, CHAMBER.half + 2], [0, -(CHAMBER.half + 2)]]) {
      assert.equal(world.get(at(dx, CHAMBER.floor + 1, dz)), BEDROCK);
    }
    // The doorway faces the arrival; the arrival is on sand; the exit pads are on bedrock.
    for (let dy = 1; dy <= 3; dy += 1) {
      assert.equal(world.get(at(0, dy, TEMPLE.half)), 'minecraft:air', 'the doorway is open');
    }
    assert.equal(world.get(key({ x: Math.floor(layout.arrival.x), y: GROUND, z: Math.floor(layout.arrival.z) })), SAND);
    assert.equal(layout.arrival.y, GROUND + 1);
    assert.ok(layout.exitPad.every(cell => world.get(key({ ...cell, y: GROUND - 1 })) === BEDROCK));
    assert.ok(!world.has(at(0, 1, TEMPLE.half + 3)) || world.get(at(0, 1, TEMPLE.half + 3)) === 'minecraft:air', 'nothing in the way in');
  }
  assert.ok(shapes.size > 1, 'the dead bushes move from copy to copy');
});

test('the jungle temple: a tripwire wired to arrows, and one lever of three wired to the iron door', async () => {
  const {
    jungleTemple, GROUND, TEMPLE, STAIRS, TRAP, PUZZLE, puzzleDust, COBBLE, HOOK, WIRE, DUST, DISPENSER, LEVER, DOOR, CHEST_TABLE,
  } = await import('./blueprints/jungle-temple.js');
  const expedition = findExpedition('jungle_temple');
  assert.equal(expedition.unlock.tier, 'builder');
  assert.equal(expedition.unlock.rule, 'tier_rank');
  const centre = instanceCentre(9);
  const key = at => `${at.x},${at.y},${at.z}`;
  const AIR = 'minecraft:air';
  const wiredLevers = new Set();
  for (let seed = 1; seed <= 20; seed += 1) {
    const layout = jungleTemple.layout(centre, seed);
    const steps = jungleTemple.steps(centre, expedition, seed);
    const world = play(steps);
    const at = (dx, dy, dz) => key({ x: centre.x + dx, y: GROUND + dy, z: centre.z + dz });
    const get = ([dx, dy, dz]) => world.get(at(dx, dy, dz)) ?? AIR;
    const around = ([dx, dy, dz]) => [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]].map(([a, b, c]) => [dx + a, dy + b, dz + c]);
    const same = (a, b) => a.every((value, index) => value === b[index]);
    const touches = (a, b) => around(a).some(cell => same(cell, b));
    // A dust line: every cell is dust, each touches the next, and none is open to a room.
    const checkLine = (cells, label) => {
      cells.forEach((cell, index) => {
        assert.equal(get(cell), DUST, `${label} dust at ${cell}`);
        if (index > 0) {
          assert.ok(touches(cells[index - 1], cell), `${label} dust joins up at ${cell}`);
        }
        assert.ok(around(cell).every(next => get(next) !== AIR), `${label} dust at ${cell} is hidden in the rock`);
      });
    };
    // The way in, the stairs, and the basement are open from the hall.
    for (let dy = 1; dy <= 3; dy += 1) {
      assert.equal(get([0, dy, TEMPLE.halfZ]), AIR, 'the doorway is open');
    }
    for (const { dx, floor, dz } of STAIRS) {
      assert.notEqual(get([dx, floor, dz]), AIR, `a step at ${dz}`);
      for (let dy = floor + 1; dy <= floor + 3; dy += 1) {
        assert.equal(get([dx, dy, dz]), AIR, `headroom over the step at ${dz}`);
      }
    }
    const passable = new Set([AIR, WIRE, DOOR, HOOK, LEVER]);
    const reached = new Set();
    const queue = [[0, 1, 0]];
    while (queue.length) {
      const cell = queue.pop();
      const id = cell.join(',');
      if (reached.has(id) || !passable.has(get(cell)) || Math.abs(cell[0]) > 30 || Math.abs(cell[2]) > 30 || cell[1] < -10 || cell[1] > 2) {
        continue;
      }
      reached.add(id);
      queue.push(...around(cell));
    }
    for (const cell of [[-4, -4, -6], [-5, -3, -5], [2, -4, 0], [4, -4, -4], [4, -3, -6]]) {
      assert.ok(reached.has(cell.join(',')), `the basement reaches ${cell}`);
    }
    // The arrow trap: the wire between two hooks on solid walls, wired to a dispenser of arrows.
    assert.equal(get(TRAP.wire), WIRE);
    for (const hook of TRAP.hooks) {
      assert.equal(get(hook.at), HOOK);
      assert.equal(get(hook.wall), COBBLE, 'the hook hangs on rock');
      assert.ok(touches(hook.at, TRAP.wire), 'the hook holds the wire');
    }
    assert.ok(touches(TRAP.dust[0], TRAP.hooks[1].wall), 'the wiring starts at the east hook\'s wall block');
    checkLine(TRAP.dust, 'trap');
    assert.ok(touches(TRAP.dust.at(-1), TRAP.dispenser), 'the wiring ends at the dispenser');
    assert.equal(get(TRAP.dispenser), DISPENSER);
    assert.equal(get([-4, -4, -6]), AIR, 'the dispenser shoots down the corridor');
    const arrows = steps.filter(step => step.op === 'item' && key(step.at) === at(...TRAP.dispenser));
    assert.equal(arrows.length, 1);
    assert.equal(arrows[0].item, 'minecraft:arrow');
    assert.ok(arrows[0].amount >= 5);
    // The puzzle: three levers on rock, and only the wired one's rock touches the hidden line.
    const wired = PUZZLE.levers.filter(dz => get([6, -3, dz]) === DUST);
    assert.equal(wired.length, 1, 'one lever is wired');
    wiredLevers.add(wired[0]);
    for (const dz of PUZZLE.levers) {
      assert.equal(get([4, -3, dz]), LEVER);
      assert.equal(get([5, -3, dz]), COBBLE, 'the lever is on rock');
      if (dz !== wired[0]) {
        assert.ok(around([5, -3, dz]).every(next => get(next) !== DUST), `the lever at ${dz} is a decoy`);
      }
    }
    const line = puzzleDust(wired[0]);
    checkLine(line, 'puzzle');
    assert.ok(touches(line[0], [5, -3, wired[0]]), 'the line starts at the wired lever\'s rock');
    const [doorX, doorY, doorZ] = PUZZLE.door;
    assert.equal(get([doorX, doorY, doorZ]), DOOR);
    assert.equal(get([doorX, doorY + 1, doorZ]), DOOR);
    assert.ok(touches(line.at(-1), [doorX, doorY + 1, doorZ]), 'the line ends at the door');
    // Two chests of jungle temple loot with room to open them.
    const tables = new Map(steps.filter(step => step.op === 'loot').map(step => [key(step.at), step.table]));
    for (const chest of [TRAP.chest, PUZZLE.chest]) {
      assert.equal(get(chest), 'minecraft:chest');
      assert.equal(tables.get(at(...chest)), CHEST_TABLE);
      assert.equal(get([chest[0], chest[1] + 1, chest[2]]), AIR);
    }
    // The arrival is on grass, the exit pads are on bedrock, and the way in is clear.
    assert.equal(world.get(key({ x: Math.floor(layout.arrival.x), y: GROUND, z: Math.floor(layout.arrival.z) })), GRASS);
    assert.ok(layout.exitPad.every(cell => world.get(key({ ...cell, y: GROUND - 1 })) === BEDROCK));
    for (let dz = TEMPLE.halfZ + 1; dz <= 18; dz += 1) {
      assert.ok(get([0, 1, dz]) === AIR, `nothing in the way in at ${dz}`);
    }
  }
  assert.deepEqual([...wiredLevers].sort(), [...PUZZLE.levers].sort(), 'every lever is the wired one in some copy');
});

test('the monument: a walled lagoon, three elder guardians, sponges, and gold in the core', async () => {
  const {
    monument, GROUND, SAND, WATER, PRISMARINE, BRICKS, DARK, LANTERN, GOLD, SPONGE, ELDER,
    SEA, SHORE, HALL, WINGS, PENTHOUSE, CORE, ENTRANCE, WING_DOOR, ROOF_HOLE, SPONGES, elderSpots,
  } = await import('./blueprints/monument.js');
  const expedition = findExpedition('monument');
  assert.equal(expedition.unlock.tier, 'master');
  assert.equal(expedition.unlock.rule, 'tier_rank');
  assert.equal(expedition.wildMobs, undefined, 'no wild mobs: no fish, squid, or drowned');
  assert.ok(MOB_RULES.monument.types.includes('minecraft:guardian'));
  const { REEF_BLOCKS, CORALS, KEEP_CLEAR, coralBlock, coralPlant, coralFan, SEA_PICKLE, KELP, SEAGRASS, TROPICAL_FISH, PUFFERFISH, DOLPHIN, TURTLE } = await import('./blueprints/monument-reef.js');
  const { mobRulesFor } = await import('./expedition-mobs.js');
  const rules = mobRulesFor('monument');
  assert.deepEqual(rules.map(rule => rule.anchors ?? 'anchors'), ['anchors', 'reefAnchors', 'reefAnchors'], 'guardians, then reef fish and dolphins');
  assert.ok(rules[1].types.includes(TROPICAL_FISH) && rules[1].types.includes(PUFFERFISH) && rules[2].types.includes(DOLPHIN));
  assert.deepEqual(mobRulesFor('mineshaft'), [MOB_RULES.mineshaft]);
  assert.deepEqual(mobRulesFor('village'), []);
  assert.equal(GATE_ORDER.indexOf('monument'), 12, 'the gate GATE_ORDER kept for it');
  const centre = instanceCentre(10);
  const key = at => `${at.x},${at.y},${at.z}`;
  const AIR = 'minecraft:air';
  const spongeCounts = new Set();
  for (const seed of [1, 7, 42, 99]) {
    const layout = monument.layout(centre, seed);
    const steps = monument.steps(centre, expedition, seed);
    const world = play(steps);
    const at = (dx, dy, dz) => key({ x: centre.x + dx, y: GROUND + dy, z: centre.z + dz });
    const get = (dx, dy, dz) => world.get(at(dx, dy, dz)) ?? AIR;
    // The lagoon holds its water: every block round it, and under it, is solid, so none spills.
    for (let dy = SEA.floor + 1; dy <= SEA.top; dy += 1) {
      for (let dx = SEA.west; dx <= SEA.east; dx += 1) {
        assert.notEqual(get(dx, dy, SEA.north - 1), AIR, `the north bank at ${dx},${dy}`);
        assert.notEqual(get(dx, dy, SEA.south + 1), AIR, `the beach at ${dx},${dy}`);
      }
      for (let dz = SEA.north; dz <= SEA.south; dz += 1) {
        assert.notEqual(get(SEA.west - 1, dy, dz), AIR, `the west bank at ${dz},${dy}`);
        assert.notEqual(get(SEA.east + 1, dy, dz), AIR, `the east bank at ${dz},${dy}`);
      }
    }
    // No air is left in the lagoon: the water fills every room of the monument too.
    let water = 0;
    for (let dx = SEA.west; dx <= SEA.east; dx += 1) {
      for (let dz = SEA.north; dz <= SEA.south; dz += 1) {
        assert.ok(get(dx, SEA.floor, dz) === SAND || REEF_BLOCKS.includes(get(dx, SEA.floor, dz)), 'a sand floor, or coral on it');
        assert.equal(get(dx, SEA.floor - 1, dz), BEDROCK, 'bedrock under the sand');
        for (let dy = SEA.floor + 1; dy <= SEA.top; dy += 1) {
          const id = get(dx, dy, dz);
          assert.notEqual(id, AIR, `no air at ${dx},${dy},${dz}`);
          water += id === WATER ? 1 : 0;
        }
        assert.equal(get(dx, 0, dz), AIR, 'open sky over the water');
      }
    }
    assert.ok(water > 60000, `a deep lagoon (${water} water)`);
    // Sand only one block deep, over bedrock, so the shore is no sand mine; the monument's own
    // blocks are prismarine, sea lanterns, gold, and sponge.
    const sand = steps.filter(step => (step.op === 'fill' || step.op === 'block') && step.block === SAND);
    for (const step of sand) {
      const from = step.at ?? step.from;
      const to = step.at ?? step.to;
      assert.equal(from.y, to.y, 'sand one block deep');
      assert.ok(from.y === GROUND || from.y === GROUND + SEA.floor, `sand only on the shore and the sea floor (${from.y})`);
    }
    const monumentBlocks = new Set([PRISMARINE, BRICKS, DARK, LANTERN, GOLD, SPONGE, ...REEF_BLOCKS]);
    const built = new Set(steps.filter(step => step.op === 'block' || step.op === 'fill').map(step => step.block));
    for (const id of built) {
      assert.ok(monumentBlocks.has(id) || [SAND, BEDROCK, AIR, 'minecraft:lodestone', 'minecraft:polished_blackstone_bricks', 'minecraft:lantern'].includes(id), `${id} belongs`);
    }
    // The reef: all five corals on the floor, nothing on the monument or in the swim to it, plants
    // and pickles kept wet, kelp below the surface, and its animals in water (turtles on sand).
    const reefSteps = steps.filter(step => step.op === 'block' && REEF_BLOCKS.includes(step.block));
    for (const kind of CORALS) {
      assert.ok(reefSteps.some(step => step.block === coralBlock(kind)), `${kind} coral in copy ${seed}`);
    }
    assert.ok(reefSteps.some(step => step.block === KELP) && reefSteps.some(step => step.block === SEAGRASS), 'kelp and seagrass');
    assert.ok(reefSteps.some(step => step.block === SEA_PICKLE), 'sea pickles');
    for (const step of reefSteps) {
      const dx = step.at.x - centre.x;
      const dz = step.at.z - centre.z;
      const dy = step.at.y - GROUND;
      assert.ok(!KEEP_CLEAR.some(box => dx >= box.west && dx <= box.east && dz >= box.north && dz <= box.south), `reef clear of the monument at ${dx},${dz}`);
      assert.ok(dx >= SEA.west && dx <= SEA.east && dz >= SEA.north && dz <= SEA.south && dy >= SEA.floor && dy <= SEA.top - 2, `reef in the lagoon at ${dx},${dy},${dz}`);
      const plant = CORALS.some(kind => step.block === coralPlant(kind) || step.block === coralFan(kind)) || step.block === SEA_PICKLE;
      assert.equal(step.waterlogged === true, plant, `${step.block} kept wet`);
      if (step.block === KELP) {
        assert.ok(Number.isInteger(step.states.kelp_age));
      }
    }
    const mobs = steps.filter(step => step.op === 'mob');
    const counts = type => mobs.filter(step => step.type === type).length;
    assert.deepEqual([counts(ELDER), counts(TROPICAL_FISH), counts(PUFFERFISH), counts(DOLPHIN), counts(TURTLE)], [3, 10, 2, 2, 2]);
    for (const step of mobs) {
      const cell = key({ x: Math.floor(step.at.x), y: Math.floor(step.at.y), z: Math.floor(step.at.z) });
      if (step.type === TURTLE) {
        assert.equal(world.get(cell) ?? AIR, AIR, 'turtles stand on the beach');
        assert.equal(world.get(key({ x: Math.floor(step.at.x), y: Math.floor(step.at.y) - 1, z: Math.floor(step.at.z) })), SAND);
      } else {
        assert.equal(world.get(cell), WATER, `${step.type} starts in water`);
      }
    }
    assert.ok(steps.indexOf(mobs[0]) > steps.findLastIndex(step => step.op !== 'mob'), 'mobs after every block');
    assert.ok(layout.reefAnchors.every(spot => world.get(key(spot)) === WATER), 'the reef fish come back in open water');
    // The way in: from the beach, the entrance faces the arrival and opens into the hall; the
    // hall opens into both wings and up into the penthouse.
    for (let dx = -ENTRANCE.half; dx <= ENTRANCE.half; dx += 1) {
      for (let dy = ENTRANCE.bottom; dy <= ENTRANCE.top; dy += 1) {
        assert.equal(get(dx, dy, HALL.south), WATER, `the entrance is open at ${dx},${dy}`);
      }
    }
    const open = new Set([WATER]);
    const reached = new Set();
    const queue = [[0, -3, SEA.south]];
    while (queue.length) {
      const cell = queue.pop();
      const id = cell.join(',');
      if (reached.has(id) || !open.has(get(...cell))) {
        continue;
      }
      reached.add(id);
      for (const [a, b, c] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
        queue.push([cell[0] + a, cell[1] + b, cell[2] + c]);
      }
    }
    const inside = [
      ['the hall', [0, HALL.floor + 1, 6]],
      ['the west wing', [WINGS[0].west + 2, WINGS[0].bottom + 2, WINGS[0].north + 2]],
      ['the east wing', [WINGS[1].east - 2, WINGS[1].bottom + 2, WINGS[1].north + 2]],
      ['the penthouse', [PENTHOUSE.west + 1, PENTHOUSE.floor + 1, PENTHOUSE.north + 1]],
    ];
    for (const [label, cell] of inside) {
      assert.ok(reached.has(cell.join(',')), `the water reaches ${label}`);
    }
    // The hall's roof only opens into the penthouse; the wing doors go through two walls.
    assert.equal(get(ROOF_HOLE.west, HALL.roof, ROOF_HOLE.north), WATER);
    for (const wing of WINGS) {
      const x = wing.side === 'west' ? wing.east : wing.west;
      assert.equal(get(x, WING_DOOR.bottom, WING_DOOR.north), WATER, `the ${wing.side} wing's door`);
      assert.equal(get(x, WING_DOOR.top + 1, WING_DOOR.north), BRICKS, `the ${wing.side} wing's wall over its door`);
    }
    // The core: eight gold blocks, every face of them wrapped in dark prismarine.
    const gold = steps.filter(step => step.op === 'fill' && step.block === GOLD);
    assert.equal(gold.length, 1);
    assert.equal(volume(gold[0]), 8, 'eight gold blocks');
    for (let dx = CORE.west; dx <= CORE.east; dx += 1) {
      for (let dy = CORE.bottom; dy <= CORE.top; dy += 1) {
        for (let dz = CORE.north; dz <= CORE.south; dz += 1) {
          const edge = dx === CORE.west || dx === CORE.east || dy === CORE.bottom || dy === CORE.top || dz === CORE.north || dz === CORE.south;
          assert.equal(get(dx, dy, dz), edge ? DARK : GOLD, `the core at ${dx},${dy},${dz}`);
        }
      }
    }
    // The sponge room: wet sponges on the west wing's ceiling, in water, a number per copy.
    const sponges = steps.filter(step => step.op === 'block' && step.block === SPONGE);
    assert.ok(sponges.length >= SPONGES.min && sponges.length <= SPONGES.max, `${sponges.length} sponges`);
    assert.equal(new Set(sponges.map(step => key(step.at))).size, sponges.length, 'no two sponges in one place');
    for (const sponge of sponges) {
      assert.equal(sponge.at.y, GROUND + WINGS[0].top - 1, 'on the ceiling');
      assert.ok(sponge.at.x > centre.x + WINGS[0].west && sponge.at.x < centre.x + WINGS[0].east, 'in the west wing');
    }
    spongeCounts.add(JSON.stringify(sponges.map(step => key(step.at))));
    // Three elder guardians, one in each wing and one in the penthouse, added after the water.
    const elders = steps.filter(step => step.op === 'mob' && step.type === ELDER);
    assert.equal(elders.length, 3);
    const lastWater = steps.findLastIndex(step => step.block === WATER);
    assert.ok(elders.every(step => steps.indexOf(step) > lastWater), 'elder guardians come after the water');
    for (const step of elders) {
      const cell = { x: Math.floor(step.at.x), y: Math.floor(step.at.y), z: Math.floor(step.at.z) };
      assert.equal(world.get(key(cell)), WATER, `an elder guardian in water at ${key(cell)}`);
    }
    assert.equal(elderSpots().length, 3);
    // Guardians appear in the water, never inside a wall.
    assert.ok(layout.anchors.length >= 6);
    for (const anchor of layout.anchors) {
      assert.equal(world.get(key(anchor)), WATER, `a guardian spot in water at ${key(anchor)}`);
    }
    // The arrival is on the beach's sand; the exit pads are on bedrock; the way to the water is
    // clear.
    assert.equal(world.get(key({ x: Math.floor(layout.arrival.x), y: GROUND, z: Math.floor(layout.arrival.z) })), SAND);
    assert.equal(layout.arrival.y, GROUND + 1);
    assert.ok(layout.exitPad.every(cell => world.get(key({ ...cell, y: GROUND - 1 })) === BEDROCK));
    for (let dz = SEA.south + 1; dz < Math.floor(layout.arrival.z) - centre.z; dz += 1) {
      assert.equal(get(0, 1, dz), AIR, `nothing in the way to the water at ${dz}`);
    }
    assert.ok(SHORE.beach >= layout.exitPad[0].z - centre.z + 2, 'the exit arch stands on the beach');
  }
  assert.ok(spongeCounts.size > 1, 'the sponges move from copy to copy');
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

test('the camp holds two wool at most', () => {
  for (let seed = 1; seed <= 20; seed += 1) {
    const steps = BLUEPRINTS.camp.steps(instanceCentre(1), findExpedition('camp'), seed);
    const wool = steps.filter(step => /_wool$/.test(step.block ?? '')).length;
    assert.ok(wool <= 2, `seed ${seed}: ${wool} wool`);
  }
});

// Reads a capture (infrastructure/packaging/captures/<name>.grid): the block at a generated-world
// spot, as 'minecraft:<type>'.
function readCapture(name) {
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
  return ([x, y, z]) => palette[indices[((Math.floor(x) - x1) * sy + (Math.floor(y) - y1)) * sz + (Math.floor(z) - z1)]].split('|')[0];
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
