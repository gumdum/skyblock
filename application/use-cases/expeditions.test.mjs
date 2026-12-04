import test from 'node:test';
import assert from 'node:assert/strict';

import { createExpeditions } from './expeditions/expeditions.js';
import { createInstanceBuilder } from './expeditions/instance-builder.js';
import { WriteResult } from '../ports/ports.js';
import { challengesIn } from '../../domain/challenges/challenge-catalog.js';
import { EMPTY_MS, InstanceState, instanceArea, instanceCentre } from '../../domain/expeditions/instance-pool.js';
import { ISLAND_ARRIVAL, gateLayout } from '../../domain/expeditions/expedition-island.js';
import { BLUEPRINTS } from '../../domain/expeditions/blueprints/index.js';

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

function setup(shared = { instances: memory(instance => instance.index), returnPoints: memory(point => point.playerId) }) {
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
    returnPoints: shared.returnPoints,
    playerFacts: memory(fact => fact.playerId),
    challengeFacts: memory(fact => fact.playerId),
    rosters: memory(roster => roster.ownerId),
    islandState: { get: () => saved, save: value => { saved = value; } },
    time: { now: () => state.now },
    builder,
  }, { onBuilt: instance => state.built.push(instance), onBuildFailed: instance => state.failed.push(instance) });
  const runBuilder = () => {
    for (let guard = 0; guard < 50 && builder.tick() !== 'idle'; guard += 1) {
      state.tick += 1;
    }
  };
  return { expeditions, state, runBuilder, islandSaved: () => saved, shared };
}

const sprout = challengesIn('sprout').slice(0, 5).map(entry => entry.id);
const fact = (playerId, run = 1) => ({ playerId, name: playerId, active: true, mode: 'survival', slot: 3, run });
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

  expeditions.recordChallenge({ playerId: 'ann', run: 1, completed: sprout });
  assert.equal(expeditions.gateView('ann', 'dungeon').unlocked, true);
  const instance = expeditions.start({ playerId: 'ann', playerName: 'Ann', gateId: 'dungeon' });
  assert.equal(expeditions.gateView('ann', 'dungeon').own.instance.state, InstanceState.BUILDING);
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

test('teammates join; strangers and old runs cannot', () => {
  const { expeditions, runBuilder } = setup();
  for (const id of ['ann', 'bo', 'cy']) {
    expeditions.recordPlayer(fact(id));
    expeditions.recordChallenge({ playerId: id, run: 1, completed: sprout });
  }
  expeditions.recordTeam({ ownerId: 'ann', ownerName: 'Ann', members: [{ playerId: 'bo', name: 'Bo', role: 'member' }] });
  const instance = expeditions.start({ playerId: 'ann', playerName: 'Ann', gateId: 'camp' });
  runBuilder();
  assert.deepEqual(expeditions.gateView('bo', 'camp').joinable.map(entry => entry.index), [instance.index]);
  assert.deepEqual(expeditions.gateView('cy', 'camp').joinable, []);
  assert.ok(expeditions.enter({ playerId: 'bo', index: instance.index, onGround: true }));
  assert.throws(() => expeditions.enter({ playerId: 'cy', index: instance.index, onGround: true }), { code: 'not_party' });
  expeditions.recordPlayer(fact('bo', 2));
  assert.throws(() => expeditions.enter({ playerId: 'bo', index: instance.index, onGround: true }), { code: 'locked' }, 'a new Hardcore run closes the gate');
});

test('an empty expedition is cleared, a logged-out one waits, and the rejoiner goes to the gate', () => {
  const { expeditions, state, runBuilder } = setup();
  expeditions.recordPlayer(fact('ann'));
  expeditions.recordChallenge({ playerId: 'ann', run: 1, completed: sprout });
  const instance = expeditions.start({ playerId: 'ann', playerName: 'Ann', gateId: 'ruined_portal' });
  runBuilder();
  const { arrival } = expeditions.enter({ playerId: 'ann', index: instance.index, onGround: true });
  expeditions.upkeep([here('ann', arrival)]);
  expeditions.playerLeft({ playerId: 'ann', position: arrival, dimensionId: OVERWORLD });
  expeditions.upkeep([]);
  state.now += EMPTY_MS + 1;
  assert.deepEqual(expeditions.upkeep([]), [], 'parked: Ann logged out inside');
  assert.equal(expeditions.playerRejoined({ playerId: 'ann', position: arrival, dimensionId: OVERWORLD }), null, 'still there for her');
  expeditions.upkeep([here('ann', arrival)]);
  expeditions.upkeep([]);
  state.now += EMPTY_MS + 1;
  assert.equal(expeditions.upkeep([]).length, 1);
  state.written.length = 0;
  runBuilder();
  assert.ok(state.written.includes('sweep'));
  assert.equal(expeditions.instanceAt(arrival, OVERWORLD), null, 'square is free again');
  assert.deepEqual(expeditions.playerRejoined({ playerId: 'ann', position: arrival, dimensionId: OVERWORLD }), gateLayout('ruined_portal').returnSpot);
});

test('owners can end an empty expedition; a restart clears half-built ones', () => {
  const { expeditions, runBuilder, shared } = setup();
  expeditions.recordPlayer(fact('ann'));
  expeditions.recordChallenge({ playerId: 'ann', run: 1, completed: sprout });
  const instance = expeditions.start({ playerId: 'ann', playerName: 'Ann', gateId: 'camp' });
  assert.throws(() => expeditions.end({ playerId: 'ann', presence: [] }), { code: 'not_ready' });
  runBuilder();
  const inside = here('bo', instanceCentre(instance.index));
  assert.throws(() => expeditions.end({ playerId: 'ann', presence: [inside] }), { code: 'occupied' });
  assert.equal(expeditions.end({ playerId: 'ann', presence: [] }).index, instance.index);
  runBuilder();
  assert.equal(expeditions.gateView('ann', 'camp').own, null);

  const again = expeditions.start({ playerId: 'ann', playerName: 'Ann', gateId: 'camp' });
  const restarted = setup(shared); // a restart before the build ran
  restarted.expeditions.resume();
  restarted.runBuilder();
  assert.equal(restarted.expeditions.instanceAt(instanceArea(again.index).min, OVERWORLD), null);
});

test('the server console can build and clear a test expedition with nobody online', () => {
  const { expeditions, state, runBuilder } = setup();
  assert.throws(() => expeditions.startForOperator('nowhere'), { code: 'no_expedition' });
  const instance = expeditions.startForOperator('stronghold');
  runBuilder();
  assert.equal(state.built.length, 1);
  assert.ok(state.written.includes('block'));
  assert.equal(expeditions.endForOperator().index, instance.index);
  runBuilder();
  assert.equal(expeditions.instanceAt(instanceCentre(instance.index), OVERWORLD), null);
});
