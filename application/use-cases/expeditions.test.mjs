import test from 'node:test';
import assert from 'node:assert/strict';

import { createExpeditions } from './expeditions/expeditions.js';
import { createInstanceBuilder } from './expeditions/instance-builder.js';
import { createVillagerTrips, isNoPlaceForVillagers } from './expeditions/villager-trips.js';
import { WriteResult } from '../ports/ports.js';
import { challengesIn } from '../../domain/challenges/challenge-catalog.js';
import { COPY_REVISION, EMPTY_MS, InstanceState, instanceArea, instanceCentre, normalizeInstance } from '../../domain/expeditions/instance-pool.js';
import { normalizeExplorer } from '../../domain/expeditions/expedition-bindings.js';
import { ISLAND_ARRIVAL, gateLayout } from '../../domain/expeditions/expedition-island.js';
import { BLUEPRINTS } from '../../domain/expeditions/blueprints/index.js';
import { findExpedition } from '../../domain/expeditions/expedition-catalog.js';

const OVERWORLD = 'minecraft:overworld';

function memory(keyOf) {
  const map = new Map();
  return {
    get: key => map.get(key) ?? null,
    save: value => map.set(keyOf(value), value),
    all: () => [...map.values()],
    remove: key => map.delete(key),
  };
}

function setup(shared = { instances: memory(instance => instance.index), explorers: memory(explorer => explorer.playerId), returnPoints: memory(point => point.playerId), placed: memory(record => record.index) }) {
  const state = { now: 1_000_000, tick: 0, written: [], loaded: true, built: [], failed: [] };
  const builder = createInstanceBuilder({
    areaLoader: { request: () => {}, isReady: () => state.loaded, release: () => {} },
    blockWriter: {
      apply(step) {
        state.written.push(step.op);
        return step.op === 'jigsaw' ? { result: WriteResult.OK, bounds: null } : WriteResult.OK;
      },
    },
    ticker: { tick: () => state.tick },
    log: { info: () => {}, warn: () => {} },
  }, { stepBudget: 100000 });
  let saved = null;
  const expeditions = createExpeditions({
    instances: shared.instances,
    explorers: shared.explorers,
    returnPoints: shared.returnPoints,
    playerFacts: memory(fact => fact.playerId),
    challengeFacts: memory(fact => fact.playerId),
    rosters: memory(roster => roster.ownerId),
    islandState: { get: () => saved, save: value => { saved = value; } },
    time: { now: () => state.now },
    builder,
    placed: shared.placed,
  }, { onBuilt: instance => state.built.push(instance), onBuildFailed: instance => state.failed.push(instance) });
  const runBuilder = () => {
    for (let guard = 0; guard < 50 && builder.tick() !== 'idle'; guard += 1) {
      state.tick += 1;
    }
  };
  return { expeditions, state, runBuilder, islandSaved: () => saved, shared };
}

const sprout = challengesIn('sprout').map(entry => entry.id); // the whole Sprout tier, ranked up, opens the Sprout gates
const fact = (playerId, run = 1, mode = 'survival') => ({ playerId, name: playerId, active: true, mode, slot: 3, run });
const here = (playerId, position, onGround = true) => ({ playerId, position, dimensionId: OVERWORLD, onGround });

test('the island is built once, then only again when it changes', () => {
  const { expeditions, runBuilder, islandSaved, state } = setup();
  expeditions.resume();
  runBuilder();
  assert.ok(islandSaved());
  state.written.length = 0;
  expeditions.resume();
  runBuilder();
  assert.equal(state.written.length, 0);
});

test('travel there and back, a locked gate, then a dungeon start to finish', () => {
  const { expeditions, state, runBuilder } = setup();
  expeditions.recordPlayer(fact('ann'));
  const home = { x: 2048.5, y: 65, z: 10.5 };
  assert.throws(() => expeditions.travel(here('ann', home, false)), { code: 'not_on_ground' });
  assert.deepEqual(expeditions.travel(here('ann', home)), ISLAND_ARRIVAL);
  assert.equal(expeditions.gateView('ann', 'dungeon').unlocked, false);
  assert.throws(() => expeditions.start({ playerId: 'ann', playerName: 'Ann', gateId: 'dungeon' }), { code: 'locked' });

  expeditions.recordChallenge({ playerId: 'ann', run: 1, completed: sprout, ranks: [] });
  assert.equal(expeditions.gateView('ann', 'dungeon').unlocked, false, 'every Sprout challenge without the rank is not enough');
  expeditions.recordChallenge({ playerId: 'ann', run: 1, completed: sprout, ranks: ['sprout'] });
  assert.equal(expeditions.gateView('ann', 'dungeon').unlocked, true);
  const instance = expeditions.start({ playerId: 'ann', playerName: 'Ann', gateId: 'dungeon' });
  assert.equal(expeditions.gateView('ann', 'dungeon').choices[0].copy.state, InstanceState.BUILDING);
  assert.throws(() => expeditions.enter({ playerId: 'ann', index: instance.index, onGround: true }), { code: 'not_ready' });
  runBuilder();
  assert.equal(state.built.length, 1);
  assert.ok(state.written.includes('loot'));

  const { arrival } = expeditions.enter({ playerId: 'ann', index: instance.index, onGround: true });
  assert.deepEqual(arrival, BLUEPRINTS.dungeon.layout(instanceCentre(instance.index)).arrival);
  const exit = BLUEPRINTS.dungeon.layout(instanceCentre(instance.index)).exitPad[1];
  assert.equal(expeditions.isOnExit({ x: exit.x + 0.5, y: exit.y + 1, z: exit.z + 0.5 }, OVERWORLD), true);
  assert.equal(expeditions.statusOf('ann', arrival, OVERWORLD).inside.expedition.id, 'dungeon');
  assert.throws(() => expeditions.travel(here('ann', arrival)), { code: 'inside' });
  assert.deepEqual(expeditions.leave(here('ann', arrival)), gateLayout('dungeon').returnSpot);
  assert.deepEqual(expeditions.returnBack(here('ann', gateLayout('dungeon').returnSpot)), { location: { x: 2048.5, y: 65, z: 10.5 }, dimensionId: OVERWORLD });
  assert.throws(() => expeditions.returnBack(here('ann', ISLAND_ARRIVAL)), { code: 'no_return' });
});

// Ann (owner) and Bo (her teammate) are ready for the Settler gates; Cy is a stranger.
function team({ mode = 'survival' } = {}) {
  const context = setup();
  const { expeditions } = context;
  for (const id of ['ann', 'bo', 'cy']) {
    expeditions.recordPlayer(fact(id, 1, mode));
    expeditions.recordChallenge({ playerId: id, run: 1, completed: sprout, ranks: ['sprout'] });
  }
  expeditions.recordTeam({ ownerId: 'ann', ownerName: 'Ann', members: [{ playerId: 'bo', name: 'Bo', role: 'member' }] });
  return context;
}

test('a copy is kept for good: never cleared, and the same one every time', () => {
  const { expeditions, state, runBuilder } = team();
  const camp = expeditions.start({ playerId: 'ann', playerName: 'Ann', gateId: 'camp' });
  runBuilder();
  const first = expeditions.enter({ playerId: 'ann', index: camp.index, onGround: true });
  assert.equal(first.bound, true, 'the first entry binds');
  expeditions.leave(here('ann', first.arrival));
  state.now += 30 * 24 * 60 * 60 * 1000;
  assert.deepEqual(expeditions.upkeep([]), [], 'a month empty, still there');
  const view = expeditions.gateView('ann', 'camp');
  assert.equal(view.bound.instance.index, camp.index);
  assert.equal(view.bound.mayEnter, true);
  assert.deepEqual(view.choices, [], 'no fresh copy on offer');
  assert.throws(() => expeditions.start({ playerId: 'ann', playerName: 'Ann', gateId: 'camp' }), { code: 'bound' });
  assert.equal(expeditions.enter({ playerId: 'ann', index: camp.index, onGround: true }).bound, false);
  assert.equal(expeditions.statusOf('ann', ISLAND_ARRIVAL, OVERWORLD).bound[0].expedition.id, 'camp');
});

test('starting over clears every copy you own and sends your teammates out of it', () => {
  const { expeditions, runBuilder, shared } = team();
  const camp = expeditions.start({ playerId: 'ann', playerName: 'Ann', gateId: 'camp' });
  const portal = expeditions.start({ playerId: 'bo', playerName: 'Bo', gateId: 'ruined_portal' });
  runBuilder();
  const { arrival } = expeditions.enter({ playerId: 'bo', index: camp.index, onGround: true });
  expeditions.enter({ playerId: 'ann', index: camp.index, onGround: true });
  expeditions.enter({ playerId: 'bo', index: portal.index, onGround: true });
  assert.deepEqual(expeditions.strays([here('bo', arrival)]), [], 'Bo is where he belongs');
  assert.deepEqual(expeditions.recordPlayer(fact('ann', 1)), { startedOver: false, retired: [] }, 'the same run again');

  const result = expeditions.recordPlayer(fact('ann', 2));
  assert.equal(result.startedOver, true);
  assert.deepEqual(result.retired.map(instance => instance.index), [camp.index], 'Ann\'s camp goes; Bo\'s portal is his');
  assert.deepEqual(expeditions.strays([here('bo', arrival)]), [{ playerId: 'bo', spot: gateLayout('camp').returnSpot }], 'Bo is sent to the gate');
  assert.deepEqual(shared.explorers.get('bo').bindings, { ruined_portal: portal.index }, 'Bo is released from the camp only');
  assert.deepEqual(shared.explorers.get('ann').bindings, {}, 'Ann is released from everything');
  assert.equal(shared.explorers.get('ann').run, 2);
  assert.equal(shared.instances.get(portal.index).state, InstanceState.OPEN);
  runBuilder();
  assert.equal(shared.instances.get(camp.index), null, 'the camp is cleared');
  expeditions.recordChallenge({ playerId: 'ann', run: 2, completed: sprout, ranks: ['sprout'] });
  assert.notEqual(expeditions.start({ playerId: 'ann', playerName: 'Ann', gateId: 'camp' }).index, undefined, 'a fresh camp for the new run');
});

test('teammates share one copy; strangers cannot get in', () => {
  const { expeditions, runBuilder } = team();
  const choices = expeditions.gateView('bo', 'camp', 'Bo').choices;
  assert.deepEqual(choices.map(choice => [choice.ownerId, choice.own]), [['bo', true], ['ann', false]], 'Bo picks his own team or Ann\'s');
  const camp = expeditions.start({ playerId: 'bo', playerName: 'Bo', gateId: 'camp', ownerId: 'ann' });
  assert.equal(camp.ownerId, 'ann');
  assert.equal(camp.startedBy, 'bo');
  runBuilder();
  assert.equal(expeditions.gateView('ann', 'camp').choices[0].copy.index, camp.index, 'Ann sees her team\'s copy');
  assert.throws(() => expeditions.start({ playerId: 'ann', playerName: 'Ann', gateId: 'camp' }), { code: 'already_built' });
  assert.throws(() => expeditions.start({ playerId: 'cy', playerName: 'Cy', gateId: 'camp', ownerId: 'ann' }), { code: 'not_team' });
  assert.deepEqual(expeditions.gateView('cy', 'camp').choices.map(choice => choice.ownerId), ['cy']);
  assert.throws(() => expeditions.enter({ playerId: 'cy', index: camp.index, onGround: true }), { code: 'not_team' });
  expeditions.enter({ playerId: 'bo', index: camp.index, onGround: true });
  expeditions.enter({ playerId: 'ann', index: camp.index, onGround: true });
  expeditions.recordPlayer(fact('bo', 2));
  assert.throws(() => expeditions.enter({ playerId: 'bo', index: camp.index, onGround: true }), { code: 'locked' }, 'a new run closes the gate until the challenges are done again');
});

test('leaving a team locks you out of its copy, and never gets you a fresh one', () => {
  const { expeditions, runBuilder } = team();
  const camp = expeditions.start({ playerId: 'ann', playerName: 'Ann', gateId: 'camp' });
  runBuilder();
  const { arrival } = expeditions.enter({ playerId: 'bo', index: camp.index, onGround: true });
  expeditions.recordTeam({ ownerId: 'ann', ownerName: 'Ann', members: [] });
  const view = expeditions.gateView('bo', 'camp');
  assert.equal(view.bound.mayEnter, false);
  assert.deepEqual(view.choices, []);
  assert.throws(() => expeditions.enter({ playerId: 'bo', index: camp.index, onGround: true }), { code: 'not_team' });
  assert.throws(() => expeditions.start({ playerId: 'bo', playerName: 'Bo', gateId: 'camp' }), { code: 'bound' });
  assert.deepEqual(expeditions.strayDestination({ playerId: 'bo', position: arrival, dimensionId: OVERWORLD }), gateLayout('camp').returnSpot, 'still inside, sent to the gate');
  expeditions.recordTeam({ ownerId: 'ann', ownerName: 'Ann', members: [{ playerId: 'bo', name: 'Bo', role: 'member' }] });
  assert.equal(expeditions.gateView('bo', 'camp').bound.mayEnter, true, 'invited back');
  assert.equal(expeditions.strayDestination({ playerId: 'bo', position: arrival, dimensionId: OVERWORLD }), null);

  // Cy is bound to his own camp, then joins Ann's team: still only his own.
  const own = expeditions.start({ playerId: 'cy', playerName: 'Cy', gateId: 'camp' });
  runBuilder();
  expeditions.enter({ playerId: 'cy', index: own.index, onGround: true });
  expeditions.recordTeam({ ownerId: 'ann', ownerName: 'Ann', members: [{ playerId: 'bo', name: 'Bo', role: 'member' }, { playerId: 'cy', name: 'Cy', role: 'member' }] });
  assert.equal(expeditions.gateView('cy', 'camp').bound.instance.index, own.index);
  assert.throws(() => expeditions.enter({ playerId: 'cy', index: camp.index, onGround: true }), { code: 'bound_elsewhere' });
});

test('only the gate lets you in: anyone else in a copy (portal, elytra, pearl) goes to its gate', () => {
  const { expeditions, runBuilder } = team();
  const camp = expeditions.start({ playerId: 'ann', playerName: 'Ann', gateId: 'camp' });
  runBuilder();
  const { arrival } = expeditions.enter({ playerId: 'ann', index: camp.index, onGround: true });
  const standing = (playerId, extra = {}) => ({ playerId, position: arrival, dimensionId: OVERWORLD, onGround: true, exempt: false, ...extra });
  const away = { playerId: 'cy', position: { x: 0, y: 64, z: 0 }, dimensionId: OVERWORLD, onGround: true, exempt: false };
  assert.deepEqual(expeditions.strays([standing('ann'), away]), [], 'Ann came in by the gate; Cy is elsewhere');
  assert.deepEqual(expeditions.strays([standing('cy')]), [{ playerId: 'cy', spot: gateLayout('camp').returnSpot }], 'a stranger is sent to the gate');
  assert.deepEqual(expeditions.strays([standing('bo')]), [{ playerId: 'bo', spot: gateLayout('camp').returnSpot }], 'a teammate who never came in by the gate too');
  assert.deepEqual(expeditions.strays([standing('cy', { exempt: true })]), [], 'operators in Creative or Spectator are left be');
  assert.deepEqual(expeditions.strays([standing('cy', { position: { ...arrival, x: arrival.x + 512 } })]), [{ playerId: 'cy', spot: ISLAND_ARRIVAL }], 'an empty square: the island');
  assert.deepEqual(expeditions.strays([standing('ann', { dimensionId: 'minecraft:nether' })]), [], 'the Nether has no squares');
});

test('a Hardcore death starts over: your copies are cleared, and teammates are released from them', () => {
  const { expeditions, runBuilder, shared } = team({ mode: 'hardcore' });
  const camp = expeditions.start({ playerId: 'ann', playerName: 'Ann', gateId: 'camp' });
  const portal = expeditions.start({ playerId: 'ann', playerName: 'Ann', gateId: 'ruined_portal' });
  runBuilder();
  expeditions.enter({ playerId: 'ann', index: camp.index, onGround: true });
  expeditions.enter({ playerId: 'bo', index: camp.index, onGround: true });
  expeditions.enter({ playerId: 'ann', index: portal.index, onGround: true });

  const { released, retired } = expeditions.playerDied('ann');
  assert.equal(released, true);
  assert.deepEqual(retired.map(instance => instance.index).sort(), [camp.index, portal.index].sort());
  assert.equal(expeditions.gateView('ann', 'camp').bound, null);
  assert.equal(expeditions.gateView('bo', 'camp').bound, null, 'Bo is released from her old camp');
  assert.equal(shared.instances.get(camp.index).state, InstanceState.CLEARING);
  runBuilder();
  assert.equal(expeditions.gateView('ann', 'camp').choices[0].copy, null, 'her team gets a fresh camp');
  const fresh = expeditions.start({ playerId: 'ann', playerName: 'Ann', gateId: 'camp' });
  runBuilder();
  assert.equal(expeditions.enter({ playerId: 'bo', index: fresh.index, onGround: true }).bound, true, 'Bo may bind to the fresh one');
  // Her new run's fact changes nothing more: the death already started her over, and the fresh camp
  // her team built since stays.
  assert.deepEqual(expeditions.recordPlayer(fact('ann', 2, 'hardcore')), { startedOver: false, retired: [] });
  assert.equal(shared.instances.get(fresh.index).state, InstanceState.OPEN);

  // A Survival death changes nothing.
  expeditions.recordPlayer(fact('cy'));
  assert.equal(expeditions.playerDied('cy').released, false);
});

test('the binding warning can be turned off for good', () => {
  const { expeditions, runBuilder } = team();
  assert.equal(expeditions.gateView('ann', 'camp').skipWarning, false);
  const camp = expeditions.start({ playerId: 'ann', playerName: 'Ann', gateId: 'camp' });
  runBuilder();
  expeditions.enter({ playerId: 'ann', index: camp.index, onGround: true, skipWarning: true });
  assert.equal(expeditions.gateView('ann', 'dungeon').skipWarning, true);
});

test('copies from before 0.2.0 are cleared at startup unless someone is bound to them', () => {
  const { expeditions, shared, runBuilder } = team();
  const old = { expeditionId: 'dungeon', ownerId: 'ann', ownerName: 'Ann', state: InstanceState.OPEN };
  shared.instances.save(normalizeInstance({ ...old, index: 0 }));
  shared.instances.save(normalizeInstance({ ...old, index: 1, expeditionId: 'amethyst_geode' }));
  shared.explorers.save(normalizeExplorer({ playerId: 'bo', bindings: { amethyst_geode: 1 } }));
  assert.deepEqual(expeditions.resume().map(({ instance, reason }) => [instance.index, reason]), [[0, 'revision']]);
  runBuilder();
  assert.equal(shared.instances.get(0), null, 'the grass-floored dungeon is gone');
  assert.equal(shared.instances.get(1).state, InstanceState.OPEN, 'a copy someone is bound to stays');
  assert.equal(expeditions.gateView('ann', 'dungeon').choices[0].copy, null, 'Ann can start a fresh dungeon');
  assert.equal(expeditions.start({ playerId: 'ann', playerName: 'Ann', gateId: 'dungeon' }).revision, COPY_REVISION);
});

test('copies built from an older design are cleared at startup and their teams released; the Village is kept', () => {
  const { expeditions, shared, runBuilder } = team();
  const outpost = findExpedition('pillager_outpost');
  assert.ok(outpost.design > 1, 'the outpost is the game\'s own, copied');
  assert.equal(findExpedition('village').design, 1, 'the Village is the approved design');
  const copy = { ownerId: 'ann', ownerName: 'Ann', state: InstanceState.OPEN, revision: COPY_REVISION };
  shared.instances.save(normalizeInstance({ ...copy, index: 0, expeditionId: 'pillager_outpost' }));
  shared.instances.save(normalizeInstance({ ...copy, index: 1, expeditionId: 'village' }));
  shared.instances.save(normalizeInstance({ ...copy, index: 2, expeditionId: 'pillager_outpost', ownerId: 'cy', ownerName: 'Cy', design: outpost.design }));
  shared.explorers.save(normalizeExplorer({ playerId: 'ann', bindings: { pillager_outpost: 0, village: 1 } }));
  shared.explorers.save(normalizeExplorer({ playerId: 'bo', bindings: { pillager_outpost: 0 } }));
  assert.deepEqual(expeditions.resume().map(({ instance, reason }) => [instance.index, reason]), [[0, 'design']]);
  runBuilder();
  assert.equal(shared.instances.get(0), null, 'the hand-built outpost is gone, though Ann and Bo were bound to it');
  assert.deepEqual(shared.explorers.get('ann').bindings, { village: 1 }, 'Ann keeps her Village');
  assert.deepEqual(shared.explorers.get('bo').bindings, {});
  assert.equal(shared.instances.get(1).state, InstanceState.OPEN, 'the Village stays');
  assert.equal(shared.instances.get(2).state, InstanceState.OPEN, 'a copy of the new design stays');
  assert.equal(expeditions.startForOperator('pillager_outpost').design, outpost.design);
});

test('a restart clears half-built copies, and a lost one can be started again', () => {
  const { expeditions, shared } = team();
  const again = expeditions.start({ playerId: 'ann', playerName: 'Ann', gateId: 'camp' });
  const restarted = setup(shared); // a restart before the build ran
  restarted.expeditions.recordPlayer(fact('ann'));
  restarted.expeditions.recordChallenge({ playerId: 'ann', run: 1, completed: sprout, ranks: ['sprout'] });
  restarted.expeditions.resume();
  restarted.runBuilder();
  assert.equal(restarted.expeditions.instanceAt(instanceArea(again.index).min, OVERWORLD), null);
  assert.ok(restarted.expeditions.start({ playerId: 'ann', playerName: 'Ann', gateId: 'camp' }));
});

test('mineshaft monsters are told where everyone inside stands, so they keep their distance', () => {
  const { expeditions, runBuilder } = setup();
  const mine = expeditions.startForOperator('mineshaft');
  runBuilder();
  const centre = instanceCentre(mine.index);
  const inside = [{ ...centre, y: 41 }, { ...centre, x: centre.x + 20, y: 41 }];
  const outside = { x: 0, y: 64, z: 0 };
  const targets = expeditions.mobTargets([...inside, outside].map((position, n) => here(`p${n}`, position)));
  assert.equal(targets.length, 1);
  assert.equal(targets[0].rule.playerClearance, 24);
  assert.deepEqual(targets[0].players, inside, 'both players inside, not the one elsewhere');
});

test('the server console can build and clear a test expedition with nobody online', () => {
  const { expeditions, state, runBuilder } = setup();
  assert.throws(() => expeditions.startForOperator('nowhere'), { code: 'no_expedition' });
  const instance = expeditions.startForOperator('stronghold');
  runBuilder();
  assert.equal(state.built.length, 1);
  assert.ok(state.written.includes('block'));
  assert.deepEqual(expeditions.endForOperator().map(entry => entry.index), [instance.index]);
  runBuilder();
  assert.equal(expeditions.instanceAt(instanceCentre(instance.index), OVERWORLD), null);
  const left = expeditions.startForOperator('camp');
  runBuilder();
  expeditions.upkeep([]);
  state.now += EMPTY_MS + 1;
  assert.deepEqual(expeditions.upkeep([]).map(entry => entry.index), [left.index], 'an empty test copy is cleared');
});

test('moving to the next tile survives Bedrock removing ticking areas at the end of the tick', () => {
  // Like the real loader on Bedrock: request() removes the old area and adds the new one, and a
  // removal only lands at the end of the tick, taking any area added in that tick with it.
  let tick = 0;
  let area = null;
  let doomed = false;
  const release = () => { if (area) doomed = true; };
  const builder = createInstanceBuilder({
    areaLoader: { request: bounds => { release(); area = bounds; }, isReady: () => area !== null, release },
    blockWriter: { apply: () => WriteResult.OK },
    ticker: { tick: () => tick },
    log: { info: () => {}, warn: () => {} },
  });
  const tile = n => ({ bounds: { min: { x: n * 48, y: 0, z: 0 }, max: { x: n * 48 + 47, y: 127, z: 47 } }, steps: [{ op: 'block' }] });
  let done = false;
  builder.enqueue({ key: 'clear:0', kind: 'clear', tiles: [tile(0), tile(1), tile(2)], onDone: () => { done = true; } });
  for (; tick < 50 && !done; tick += 1) {
    builder.tick();
    if (doomed) {
      area = null;
      doomed = false;
    }
  }
  assert.equal(done, true, 'every tile loaded without waiting for the load timeout');
});

test('a tile Bedrock is slow to load is asked for again, and a failed clearing is retried', () => {
  // The area only loads once it has been asked for twice: the nudge must do that well before the
  // 600-tick timeout.
  let tick = 0;
  let requests = 0;
  const warnings = [];
  const builder = createInstanceBuilder({
    areaLoader: { request: () => { requests += 1; }, isReady: () => requests >= 2, release: () => {} },
    blockWriter: { apply: () => WriteResult.OK },
    ticker: { tick: () => tick },
    log: { info: () => {}, warn: text => warnings.push(text) },
  });
  let done = false;
  builder.enqueue({ key: 'clear:0', kind: 'clear', tiles: [{ bounds: instanceArea(0), steps: [{ op: 'block' }] }], onDone: () => { done = true; } });
  for (; tick < 300 && !done; tick += 1) {
    builder.tick();
  }
  assert.equal(done, true);
  assert.deepEqual(warnings, [], 'a nudge is not a failed attempt');

  const { expeditions, state, runBuilder, shared } = setup();
  const instance = expeditions.startForOperator('camp');
  runBuilder();
  state.loaded = false;
  expeditions.endForOperator();
  for (let round = 0; round < 60; round += 1) {
    runBuilder(); // 50 ticks a round: long enough for all three attempts to fail
  }
  assert.equal(shared.instances.get(instance.index).state, InstanceState.CLEARING, 'a failed clearing leaves the square waiting');
  state.loaded = true;
  expeditions.upkeep([]);
  runBuilder();
  assert.equal(shared.instances.get(instance.index), null, 'the clearing ran again and finished');
});

test('exit arches are locked, and wild mobs are turned away', () => {
  const { expeditions, runBuilder } = setup();
  expeditions.recordPlayer(fact('ann'));
  expeditions.recordChallenge({ playerId: 'ann', run: 1, completed: sprout, ranks: ['sprout'] });
  const instance = expeditions.start({ playerId: 'ann', playerName: 'Ann', gateId: 'ruined_portal' });
  runBuilder();
  const layout = BLUEPRINTS.ruined_portal.layout(instanceCentre(instance.index));
  const pad = layout.exitPad[0];
  assert.equal(expeditions.isExitArch(pad, OVERWORLD), true);
  assert.equal(expeditions.isExitArch({ ...pad, x: pad.x - 1, y: pad.y + 4 }, OVERWORLD), true, 'the pillar lantern');
  assert.equal(expeditions.isExitArch({ ...pad, z: pad.z - 2 }, OVERWORLD), false);
  assert.equal(expeditions.isExitArch(pad, 'minecraft:nether'), false);
  const spot = { position: layout.arrival, dimensionId: OVERWORLD };
  const skeleton = { isMob: true, isMonster: true, ours: false, cause: 'Spawned' };
  assert.equal(expeditions.removesMob({ ...skeleton, ...spot }), true);
  assert.equal(expeditions.removesMob({ ...skeleton, isMob: false, ...spot }), false, 'an item');
  assert.equal(expeditions.removesMob({ ...skeleton, position: { x: 0, y: 64, z: 0 }, dimensionId: OVERWORLD }), false, 'outside expeditions');
});

test('an expedition\'s ground is locked but for the treasure, and the map finds the X', () => {
  const { expeditions, runBuilder } = setup();
  const instance = expeditions.startForOperator('shipwreck');
  assert.equal(expeditions.treasureAt(instanceCentre(instance.index), OVERWORLD), null, 'not until it is built');
  runBuilder();
  const layout = BLUEPRINTS.shipwreck.layout(instanceCentre(instance.index), instance.seed);
  const centre = instanceCentre(instance.index);
  assert.deepEqual(expeditions.treasureAt(layout.arrival, OVERWORLD), layout.treasure);
  assert.equal(expeditions.treasureAt({ x: 0, y: 64, z: 0 }, OVERWORLD), null, 'outside any copy');
  const sand = { x: centre.x, y: 63, z: centre.z + 12 };
  assert.equal(expeditions.isLockedBlock(sand, OVERWORLD, 'minecraft:sand'), true);
  assert.equal(expeditions.isLockedBlock(layout.digSpots[0], OVERWORLD, 'minecraft:sand'), false, 'the X can be dug');
  assert.equal(expeditions.isLockedBlock(sand, OVERWORLD, 'minecraft:spruce_planks'), false, 'the ship is there to take');
  assert.equal(expeditions.isLockedBlock(sand, 'minecraft:nether', 'minecraft:sand'), false);
  assert.equal(expeditions.isLockedBlock({ x: 0, y: 63, z: 0 }, OVERWORLD, 'minecraft:grass_block'), false, 'islands are not expeditions');
});

test('a block a player places in an expedition can be broken again, even ground', () => {
  const { expeditions, runBuilder, shared } = setup();
  const instance = expeditions.startForOperator('shipwreck');
  runBuilder();
  const centre = instanceCentre(instance.index);
  const ground = { x: centre.x, y: 63, z: centre.z + 12 };
  const dirt = { x: centre.x + 0.4, y: 64, z: centre.z + 12.7 };
  assert.equal(expeditions.isLockedBlock(dirt, OVERWORLD, 'minecraft:dirt'), true, 'dirt of unknown origin is ground');
  assert.equal(expeditions.notePlaced(dirt, OVERWORLD, 'minecraft:dirt'), true);
  assert.equal(expeditions.isLockedBlock(dirt, OVERWORLD, 'minecraft:dirt'), false, 'placed dirt can be broken');
  assert.equal(expeditions.isLockedBlock(dirt, OVERWORLD, 'minecraft:farmland'), false, 'and stays theirs once tilled');
  assert.equal(expeditions.isLockedBlock(ground, OVERWORLD, 'minecraft:sand'), true, 'the copy\'s own ground stays');
  assert.equal(expeditions.notePlaced(dirt, OVERWORLD, 'minecraft:oak_planks'), false, 'other kinds need no note');
  assert.equal(expeditions.noteRemoved(dirt, OVERWORLD), true);
  assert.equal(expeditions.isLockedBlock(dirt, OVERWORLD, 'minecraft:dirt'), true, 'forgotten once broken');
  assert.equal(expeditions.noteRemoved(dirt, OVERWORLD), false);
  assert.equal(expeditions.notePlaced({ x: 0, y: 64, z: 0 }, OVERWORLD, 'minecraft:dirt'), false, 'islands are not expeditions');
  expeditions.notePlaced(dirt, OVERWORLD, 'minecraft:dirt');
  assert.ok(shared.placed.get(instance.index));
  assert.equal(expeditions.endForOperator().length > 0, true);
  runBuilder();
  assert.equal(shared.placed.get(instance.index), null, 'a cleared copy forgets its placed blocks');
});

test('villager trips: quote, check, then charge only what was moved', () => {
  const bag = { 'minecraft:emerald': 130, 'minecraft:diamond': 2 };
  let level = 25;
  const taken = [];
  const trips = createVillagerTrips({
    carried: {
      counts: (playerId, items) => Object.fromEntries(items.map(item => [item, bag[item] ?? 0])),
      take: (playerId, items) => items.forEach(({ item, count }) => { bag[item] -= count; taken.push([item, count]); }),
    },
    experience: { levelOf: () => level, spendLevels: (playerId, levels) => { level -= levels; } },
  });
  const home = { location: { x: 1000, y: 70, z: 1000 }, dimensionId: OVERWORLD };
  assert.equal(trips.quote({ playerId: 'p', count: 2 }).short, null);
  assert.equal(trips.quote({ playerId: 'p', count: 2 }).text, '128 emeralds, 2 diamonds, and 20 levels');
  assert.throws(() => trips.check({ playerId: 'p', count: 3, spawn: home }), { code: 'too_many_villagers' });
  assert.throws(() => trips.check({ playerId: 'p', count: 1, spawn: { location: { x: 0, y: 64, z: 0 }, dimensionId: OVERWORLD } }), { code: 'bad_spawn' }, 'the lobby');
  assert.throws(() => trips.check({ playerId: 'p', count: 1, spawn: { location: { ...instanceCentre(2), y: 64 }, dimensionId: OVERWORLD } }), { code: 'bad_spawn' }, 'an expedition');
  assert.deepEqual(trips.check({ playerId: 'p', count: 2, spawn: home }), { x: 1000.5, y: 70.6, z: 1000.5 });
  assert.deepEqual(taken, [], 'checking takes nothing');
  trips.charge({ playerId: 'p', count: 1 });
  assert.deepEqual([bag['minecraft:emerald'], bag['minecraft:diamond'], level], [66, 1, 15], 'one villager moved, one paid for');
  assert.throws(() => trips.check({ playerId: 'p', count: 2, spawn: home }), { code: 'cannot_pay' });
  assert.equal(isNoPlaceForVillagers({ x: 1000, y: 70, z: 1000 }), false);
});


test('the server console can clear a player\'s copy so the team\'s next trip builds a fresh one', () => {
  const { expeditions, runBuilder, shared } = team();
  const camp = expeditions.start({ playerId: 'bo', playerName: 'Bo', gateId: 'camp', ownerId: 'ann' });
  runBuilder();
  const inside = expeditions.enter({ playerId: 'ann', index: camp.index, onGround: true });
  expeditions.enter({ playerId: 'bo', index: camp.index, onGround: true });
  assert.throws(() => expeditions.clearCopyForOperator({ ownerName: 'Ann', expeditionId: 'camp', presence: [here('bo', inside.arrival)] }), { code: 'occupied' }, 'not while someone is in it');
  expeditions.leave(here('ann', inside.arrival));
  expeditions.leave(here('bo', inside.arrival));
  const away = [here('ann', ISLAND_ARRIVAL)];
  assert.throws(() => expeditions.clearCopyForOperator({ ownerName: 'Nobody', expeditionId: 'camp', presence: away }), { code: 'no_single_copy' });
  assert.throws(() => expeditions.clearCopyForOperator({ ownerName: 'Ann', expeditionId: 'dungeon', presence: away }), { code: 'no_single_copy' });
  const { instance, released } = expeditions.clearCopyForOperator({ ownerName: 'ann', expeditionId: 'camp', presence: away });
  assert.equal(instance.index, camp.index);
  assert.deepEqual(released.sort(), ['ann', 'bo'], 'both teammates are released');
  runBuilder();
  assert.equal(shared.instances.get(camp.index), null, 'the copy is cleared away');
  assert.equal(expeditions.gateView('ann', 'camp').bound, null);
  assert.equal(expeditions.gateView('ann', 'camp').choices[0].copy, null, 'a fresh copy is on offer');
  const fresh = expeditions.start({ playerId: 'ann', playerName: 'Ann', gateId: 'camp' });
  runBuilder();
  assert.equal(expeditions.enter({ playerId: 'ann', index: fresh.index, onGround: true }).bound, true);
});

// A fake world for the instance builder alone: areas load at once unless told not to.
function builderWorld({ loads = true } = {}) {
  let now = 0;
  const applied = [];
  const warnings = [];
  const builder = createInstanceBuilder({
    areaLoader: { request() {}, release() {}, isReady: () => loads },
    blockWriter: { apply(step) { applied.push({ tick: now, step }); return WriteResult.OK; } },
    ticker: { tick: () => now },
    log: { info() {}, warn: text => warnings.push(text) },
  });
  return { builder, applied, warnings, advance() { now += 1; return builder.tick(); } };
}

test('the builder places one structure file a tick, so a big copy never holds a tick (2026-12-08 watchdog)', () => {
  const world = builderWorld();
  const bounds = { min: { x: 0, y: 0, z: 0 }, max: { x: 1, y: 1, z: 1 } };
  const structure = name => ({ op: 'structure', name, at: { x: 0, y: 0, z: 0 } });
  const steps = [{ op: 'block', at: { x: 0, y: 0, z: 0 }, block: 'minecraft:stone' }, structure('a'), structure('b'), structure('c'), { op: 'block', at: { x: 1, y: 0, z: 0 }, block: 'minecraft:stone' }];
  let done = false;
  world.builder.enqueue({ key: 'instance:1', kind: 'build', tiles: [{ bounds, steps }], onDone: () => { done = true; } });
  for (let tick = 0; tick < 20 && !done; tick += 1) {
    world.advance();
  }
  assert.equal(done, true);
  const ticksOf = name => world.applied.filter(entry => entry.step.name === name).map(entry => entry.tick);
  const [a, b, c] = ['a', 'b', 'c'].map(name => ticksOf(name)[0]);
  assert.ok(a < b && b < c, `each structure in its own tick (${a}, ${b}, ${c})`);
});

test('Expedition Island waits through ten load attempts before giving up; a copy gives up after three', () => {
  for (const [kind, attempts] of [['island', 10], ['build', 3]]) {
    const world = builderWorld({ loads: false });
    let failed = false;
    world.builder.enqueue({ key: kind, kind, tiles: [{ bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 1, y: 1, z: 1 } }, steps: [] }], onFailed: () => { failed = true; } });
    for (let tick = 0; tick < 20000 && !failed; tick += 1) {
      world.advance();
    }
    assert.equal(failed, true, `${kind} gives up in the end`);
    assert.equal(world.warnings.length, attempts, `${kind}: ${world.warnings.length} attempts`);
  }
});
