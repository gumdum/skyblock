import test from 'node:test';
import assert from 'node:assert/strict';

import { createIslandPurger, SAVE_EVERY_CHUNKS } from './island-reset/island-purger.js';
import { createTouchTracker } from './island-reset/touch-tracker.js';
import { createPlayerMode } from './player-mode/player-mode.js';
import { WriteResult } from '../ports/ports.js';
import { createArchipelago, normalizeArchipelago, retire, isCleared, recordPurgeProgress, ARCHIVE_MS, PurgeState } from '../../domain/ownership/archipelago.js';
import { normalizeTouchedArea } from '../../domain/island-reset/touched-area.js';
import { CHUNK_SIZE, TILE_CHUNKS, chunkOf, slotChunkSquare } from '../../domain/island-reset/purge-plan.js';
import { islandsOf } from '../services/archipelago-geometry.js';
import { slotCenter } from '../../domain/island-grid/archipelago-slots.js';
import { newProfile, normalizeProfile, startRun } from '../../domain/players/player-profile.js';
import { PlayMode } from '../../domain/players/play-mode.js';

const HEIGHT = { minY: -64, maxY: 319 };
const START = 1_800_000_000_000;

function fakeWorld() {
  const archipelagoStore = new Map();
  const touchedStore = new Map();
  const profileStore = new Map();
  const state = { now: START, tick: 0, positions: [], failNextFill: false, logs: [], reports: [] };
  const loader = { requested: null, checks: 0, readyAfter: 2, releases: 0 };
  const cleared = new Map(); // "cx,cz" -> fills
  const swept = [];
  const ports = {
    profiles: {
      get: id => (profileStore.has(id) ? normalizeProfile(JSON.parse(profileStore.get(id))) : null),
      save: profile => profileStore.set(profile.playerId, JSON.stringify(profile)),
    },
    archipelagos: {
      get: slot => (archipelagoStore.has(slot) ? normalizeArchipelago(JSON.parse(archipelagoStore.get(slot))) : null),
      save: archipelago => archipelagoStore.set(archipelago.slot, JSON.stringify(archipelago)),
      listUnfinished: () => [],
      all: () => [...archipelagoStore.values()].map(raw => normalizeArchipelago(JSON.parse(raw))),
    },
    touchedAreas: {
      get: slot => (touchedStore.has(slot) ? normalizeTouchedArea(JSON.parse(touchedStore.get(slot))) : null),
      save: area => touchedStore.set(area.slot, JSON.stringify(area)),
    },
    purgeLoader: {
      request: bounds => { loader.requested = bounds; loader.checks = 0; },
      isReady: bounds => loader.requested === bounds && ++loader.checks > loader.readyAfter,
      release: () => { loader.requested = null; loader.releases += 1; },
    },
    blockWriter: {
      apply: step => {
        assert.equal(step.op, 'fill');
        assert.equal(step.block, 'minecraft:air');
        const inside = ['x', 'z'].every(axis => loader.requested
          && step.from[axis] >= loader.requested.min[axis] && step.to[axis] <= loader.requested.max[axis]);
        assert.ok(inside, 'only writes inside the loaded tile');
        if (state.failNextFill) {
          state.failNextFill = false;
          return WriteResult.UNLOADED;
        }
        const key = `${chunkOf(step.from.x)},${chunkOf(step.from.z)}`;
        cleared.set(key, (cleared.get(key) ?? 0) + 1);
        return WriteResult.OK;
      },
    },
    creatures: { clear: volume => { swept.push(volume); return WriteResult.OK; } },
    presence: { positions: () => state.positions },
    clock: { day: () => 1, tick: () => state.tick },
    time: { now: () => state.now },
    reporter: { report: event => state.reports.push(event) },
    log: { info: text => state.logs.push(text), warn: text => state.logs.push(`WARN ${text}`) },
  };
  const addArchipelago = (slot, { retiredAt = undefined } = {}) => {
    let archipelago = createArchipelago({ slot, ownerId: `owner-${slot}`, ownerName: `Owner ${slot}`, seed: slot * 17, createdDay: 0 });
    if (retiredAt !== undefined) {
      archipelago = retire(archipelago, retiredAt);
    }
    ports.archipelagos.save(archipelago);
    return archipelago;
  };
  return { ports, state, loader, cleared, swept, addArchipelago };
}

function run(purger, env, ticks, until = () => false) {
  const results = [];
  for (let index = 0; index < ticks; index += 1) {
    env.state.tick += 1;
    results.push(purger.tick());
    if (until()) {
      break;
    }
  }
  return results;
}

test('the purger needs its ports and the world height', () => {
  const env = fakeWorld();
  assert.throws(() => createIslandPurger(env.ports), /height range/);
  const { all, ...withoutAll } = env.ports.archipelagos;
  assert.throws(() => createIslandPurger({ ...env.ports, archipelagos: withoutAll }, { heightRange: HEIGHT }), /all\(\)/);
});

test('retired islands are cleared at once, chunk by chunk, and live islands are never touched', () => {
  assert.equal(ARCHIVE_MS, 0, 'no archive period since main 0.1.15 (Gumdum, 2026-12-06)');
  const env = fakeWorld();
  env.addArchipelago(1, { retiredAt: START });
  env.addArchipelago(2);
  const purger = createIslandPurger(env.ports, { heightRange: HEIGHT });
  const plan = purger.planFor(env.ports.archipelagos.get(1));
  run(purger, env, plan.length * 6, () => isCleared(env.ports.archipelagos.get(1)));
  const slot1 = env.ports.archipelagos.get(1);
  assert.equal(isCleared(slot1), true);
  assert.equal(env.cleared.size, plan.length);
  for (const fills of env.cleared.values()) {
    assert.equal(fills, 3, 'bottom to top in three fills');
  }
  assert.equal(env.swept.length, plan.length);
  const square = slotChunkSquare(1);
  for (const key of env.cleared.keys()) {
    const [cx, cz] = key.split(',').map(Number);
    assert.ok(cx >= square.min.cx && cx <= square.max.cx && cz >= square.min.cz && cz <= square.max.cz, `${key} outside slot 1`);
  }
  assert.equal(env.loader.requested, null, 'the clearing area is released');
  assert.ok(env.state.logs.some(text => text.startsWith('Cleared slot 1')));
  assert.equal(env.ports.archipelagos.get(2).retired, false);
  assert.deepEqual(run(purger, env, 3), ['idle', 'idle', 'idle'], 'cleared slots are never cleared again');
});

test('clearing waits while a player is in the slot and resumes where it stopped, even after a restart', () => {
  const env = fakeWorld();
  env.addArchipelago(3, { retiredAt: START - ARCHIVE_MS });
  let purger = createIslandPurger(env.ports, { heightRange: HEIGHT });
  const plan = purger.planFor(env.ports.archipelagos.get(3));
  const center = slotCenter(3);

  run(purger, env, 200, () => env.cleared.size >= SAVE_EVERY_CHUNKS + 2);
  const before = env.cleared.size;
  env.state.positions = [{ x: center.x + 3, y: 70, z: center.z - 3, dimensionId: 'minecraft:overworld' }];
  assert.equal(purger.tick(), 'occupied');
  assert.equal(env.loader.requested, null);
  assert.equal(env.ports.archipelagos.get(3).purge.state, PurgeState.CLEARING);
  assert.equal(env.ports.archipelagos.get(3).purge.index, before, 'progress saved when pausing');
  assert.deepEqual(run(purger, env, 5), ['idle', 'idle', 'idle', 'idle', 'idle'], 'nothing happens while they stay');
  assert.equal(env.cleared.size, before);

  // The same player in the Nether, or in the lobby, does not hold clearing up.
  env.state.positions = [{ x: center.x, y: 70, z: center.z, dimensionId: 'minecraft:nether' }, { x: 0, y: 64, z: 0, dimensionId: 'minecraft:overworld' }];
  purger = createIslandPurger(env.ports, { heightRange: HEIGHT });
  run(purger, env, plan.length * 6, () => isCleared(env.ports.archipelagos.get(3)));
  assert.equal(isCleared(env.ports.archipelagos.get(3)), true);
  assert.equal(env.cleared.size, plan.length);
  const repeats = [...env.cleared.values()].filter(fills => fills !== 3);
  assert.ok(repeats.length <= 1, 'at most the chunk in progress is cleared twice');
});

test('progress saved under another tile size starts the clearing again from its first chunk', () => {
  const env = fakeWorld();
  env.addArchipelago(4, { retiredAt: START - ARCHIVE_MS });
  // A clearing saved by main 0.1.31 or older: 8 by 8 tiles, and no tile size in the record.
  env.ports.archipelagos.save(recordPurgeProgress(env.ports.archipelagos.get(4), 40));
  const purger = createIslandPurger(env.ports, { heightRange: HEIGHT });
  const plan = purger.planFor(env.ports.archipelagos.get(4));
  run(purger, env, plan.length * 6, () => isCleared(env.ports.archipelagos.get(4)));
  assert.equal(isCleared(env.ports.archipelagos.get(4)), true);
  assert.equal(env.cleared.size, plan.length, 'every chunk is cleared, none skipped');
});

test('clearing loads a small tile at a time, never more than 2 by 2 chunks', () => {
  const env = fakeWorld();
  env.addArchipelago(5, { retiredAt: START - ARCHIVE_MS });
  const purger = createIslandPurger(env.ports, { heightRange: HEIGHT });
  const plan = purger.planFor(env.ports.archipelagos.get(5));
  let widest = 0;
  for (let index = 0; index < plan.length * 6 && !isCleared(env.ports.archipelagos.get(5)); index += 1) {
    env.state.tick += 1;
    purger.tick();
    const area = env.loader.requested;
    if (area) {
      widest = Math.max(widest, (area.max.x - area.min.x + 1) / CHUNK_SIZE, (area.max.z - area.min.z + 1) / CHUNK_SIZE);
    }
  }
  assert.equal(isCleared(env.ports.archipelagos.get(5)), true);
  assert.equal(widest, 2);
});

test('planning a clearing builds one island blueprint a tick, and a resume does not plan again', () => {
  const env = fakeWorld();
  env.addArchipelago(6, { retiredAt: START - ARCHIVE_MS });
  const purger = createIslandPurger(env.ports, { heightRange: HEIGHT });
  const islands = islandsOf(env.ports.archipelagos.get(6)).length;
  const first = run(purger, env, islands + 1);
  assert.deepEqual(first.slice(0, islands - 1), Array(islands - 1).fill('planning'), 'one island a tick');
  assert.equal(first[islands - 1], 'loading', 'the last island finishes the plan and loads the first tile');
  assert.equal(purger.currentJob().index, 0);

  run(purger, env, 200, () => env.cleared.size >= SAVE_EVERY_CHUNKS + 2);
  const progress = purger.currentJob().index;
  purger.stop();
  assert.equal(env.ports.archipelagos.get(6).purge.index, progress);
  assert.equal(run(purger, env, 1)[0], 'loading', 'the same purger remembers the plan when it resumes');
  assert.equal(purger.currentJob().index, progress);
});

test('stopping while planning keeps the saved progress', () => {
  const env = fakeWorld();
  env.addArchipelago(7, { retiredAt: START - ARCHIVE_MS });
  env.ports.archipelagos.save(recordPurgeProgress(env.ports.archipelagos.get(7), 30, TILE_CHUNKS));
  const purger = createIslandPurger(env.ports, { heightRange: HEIGHT });
  assert.equal(run(purger, env, 1)[0], 'planning');
  assert.equal(purger.currentJob().phase, 'planning');
  purger.stop();
  assert.equal(env.ports.archipelagos.get(7).purge.index, 30);
  const islands = islandsOf(env.ports.archipelagos.get(7)).length;
  run(purger, env, islands);
  assert.equal(purger.currentJob().index, 30, 'resumes at the saved chunk once planned');
});

test('an unloaded chunk makes the purger load its area again instead of writing blind', () => {
  const env = fakeWorld();
  env.addArchipelago(4, { retiredAt: START - ARCHIVE_MS });
  const purger = createIslandPurger(env.ports, { heightRange: HEIGHT });
  run(purger, env, 50, () => env.cleared.size === 3);
  env.state.failNextFill = true;
  const results = run(purger, env, 2);
  assert.ok(results.includes('loading'));
  run(purger, env, 100000, () => isCleared(env.ports.archipelagos.get(4)));
  assert.equal(isCleared(env.ports.archipelagos.get(4)), true);
  assert.equal(env.cleared.size, purger.planFor(env.ports.archipelagos.get(4)).length);
});

test('islands retired before retirement times were kept are stamped now, and the oldest is cleared first', () => {
  const env = fakeWorld();
  env.addArchipelago(5, { retiredAt: null });
  env.addArchipelago(6, { retiredAt: START - 10 });
  const purger = createIslandPurger(env.ports, { heightRange: HEIGHT });
  run(purger, env, 1);
  assert.equal(env.ports.archipelagos.get(5).retiredAt, START, 'stamped');
  assert.equal(purger.currentJob().slot, 6);
  run(purger, env, 100000, () => isCleared(env.ports.archipelagos.get(6)));
  run(purger, env, 1);
  assert.equal(purger.currentJob()?.slot, 5, 'then the next one, straight away');
});

test('places players built in are cleared too', () => {
  const env = fakeWorld();
  env.addArchipelago(7);
  const tracker = createTouchTracker(env.ports);
  const center = slotCenter(7);
  const far = { x: center.x - 400, y: 70, z: center.z + 400 };
  assert.equal(tracker.record({ position: far, dimensionId: 'minecraft:overworld' }), true);
  assert.equal(tracker.record({ position: { ...far, x: far.x + 1 }, dimensionId: 'minecraft:overworld' }), false, 'same chunk');
  assert.equal(tracker.record({ position: { x: 3, y: 64, z: 3 }, dimensionId: 'minecraft:overworld' }), false, 'the lobby');
  assert.equal(tracker.record({ position: far, dimensionId: 'minecraft:the_end' }), false, 'other dimensions');

  env.ports.archipelagos.save(retire(env.ports.archipelagos.get(7), START - ARCHIVE_MS));
  assert.equal(tracker.record({ position: { ...far, x: far.x + 200 }, dimensionId: 'minecraft:overworld' }), false, 'retired slots are not tracked');
  const purger = createIslandPurger(env.ports, { heightRange: HEIGHT });
  run(purger, env, 100000, () => isCleared(env.ports.archipelagos.get(7)));
  assert.ok(env.cleared.has(`${chunkOf(far.x)},${chunkOf(far.z)}`));
  assert.ok(env.cleared.has(`${chunkOf(far.x) - 1},${chunkOf(far.z) + 1}`), 'with a ring around it');
  assert.ok(!env.cleared.has(`${chunkOf(far.x + 200)},${chunkOf(far.z)}`));
});

test('Start Over retires the islands with the time, reports it, and can be used again straight away', () => {
  const env = fakeWorld();
  const modes = createPlayerMode(env.ports);
  env.addArchipelago(8);
  const profile = startRun(newProfile({ playerId: 'owner-8', name: 'Owner 8' }), { slot: 8, mode: PlayMode.HARDCORE, day: 1 });
  env.ports.profiles.save(profile);
  assert.throws(() => modes.startOver('nobody'), { code: 'no_active_run' });

  const result = modes.startOver('owner-8');
  assert.equal(result.retiredSlot, 8);
  const archipelago = env.ports.archipelagos.get(8);
  assert.equal(archipelago.retired, true);
  assert.equal(archipelago.retiredAt, START);
  assert.deepEqual(env.state.reports.at(-1), { event: 'start_over', name: 'Owner 8', mode: PlayMode.HARDCORE, islandDay: 1 });
  assert.throws(() => modes.startOver('owner-8'), { code: 'no_active_run' });
});
