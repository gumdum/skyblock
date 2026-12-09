import test from 'node:test';
import assert from 'node:assert/strict';

import { createPlayerJourney, ArrivalAction } from './first-join/player-journey.js';
import { createBuildWorker } from './island-build/build-worker.js';
import { createPlayerMode } from './player-mode/player-mode.js';
import { createPlayerSettings, createMilestoneTracker } from './player-settings/player-settings.js';
import { createPlayTime } from './play-time/play-time.js';
import { WriteResult } from '../ports/ports.js';
import { blueprintOf, centreOf, islandsOf } from '../services/archipelago-geometry.js';
import { normalizeProfile } from '../../domain/players/player-profile.js';
import { normalizeArchipelago, isComplete, IslandStatus } from '../../domain/ownership/archipelago.js';
import { DeathOutcome, PlayMode } from '../../domain/players/play-mode.js';

function fakePorts() {
  const profileStore = new Map();
  const archipelagoStore = new Map();
  let nextSlot = 1;
  let tick = 0;
  let day = 3.25;
  let now = 1_800_000_000_000;
  const reports = [];
  const loader = { requested: null, readyAfter: 2, waited: 0, releases: 0 };
  const world = { blocks: new Map(), entities: [], failAt: null, writes: 0 };

  const ports = {
    profiles: {
      get: id => (profileStore.has(id) ? normalizeProfile(JSON.parse(profileStore.get(id))) : null),
      save: profile => profileStore.set(profile.playerId, JSON.stringify(profile)),
    },
    archipelagos: {
      get: slot => (archipelagoStore.has(slot) ? normalizeArchipelago(JSON.parse(archipelagoStore.get(slot))) : null),
      save: archipelago => archipelagoStore.set(archipelago.slot, JSON.stringify(archipelago)),
      listUnfinished: () => [...archipelagoStore.values()].map(raw => normalizeArchipelago(JSON.parse(raw))).filter(a => !a.retired && !isComplete(a)),
      all: () => [...archipelagoStore.values()].map(raw => normalizeArchipelago(JSON.parse(raw))),
    },
    slots: { allocate: () => nextSlot++ },
    areaLoader: {
      request: bounds => { loader.requested = bounds; loader.waited = 0; },
      isReady: () => (loader.requested ? ++loader.waited > loader.readyAfter : false),
      release: () => { loader.requested = null; loader.releases += 1; },
    },
    blockWriter: {
      apply: step => {
        world.writes += 1;
        if (world.failAt !== null && world.writes === world.failAt) {
          return WriteResult.UNLOADED;
        }
        if (step.op === 'entity') {
          world.entities.push(step);
        } else if (step.op === 'fill') {
          for (let y = step.from.y; y <= step.to.y; y += 1) {
            world.blocks.set(`${step.from.x},${y},${step.from.z}`, step.block);
          }
        } else if (step.op === 'block') {
          world.blocks.set(`${step.at.x},${step.at.y},${step.at.z}`, step.block);
        } else if (step.op === 'feature') {
          world.blocks.set(`${step.at.x},${step.at.y},${step.at.z}`, step.fallbackBlock ?? step.name);
        }
        return WriteResult.OK;
      },
    },
    players: { isOnline: () => true, teleport: () => {}, setSpawnPoint: () => {}, notify: () => {} },
    clock: { day: () => day, tick: () => tick },
    time: { now: () => now },
    reporter: { report: event => reports.push(event) },
    log: { info: () => {}, warn: () => {} },
  };
  return {
    ports, reports, loader, world,
    advance: (ticks = 1) => { tick += ticks; },
    setDay: value => { day = value; },
    setNow: value => { now = value; },
    now: () => now,
  };
}

function runUntil(worker, env, predicate, limit = 20000) {
  for (let index = 0; index < limit; index += 1) {
    env.advance();
    worker.tick();
    if (predicate()) {
      return index;
    }
  }
  throw new Error('worker did not reach the expected state');
}

test('first join: choose mode, start, home is built first, then the player is sent home', () => {
  const env = fakePorts();
  const built = [];
  const journey = createPlayerJourney(env.ports);
  const worker = createBuildWorker(env.ports, { onIslandBuilt: event => built.push(event.islandId) });

  assert.equal(journey.arrive({ playerId: 'p1', name: 'Pat', position: { x: 0, y: 65, z: 0 } }).action, ArrivalAction.CHOOSE_MODE);
  const { profile, archipelago } = journey.start({ playerId: 'p1', name: 'Pat', mode: PlayMode.SURVIVAL });
  assert.equal(profile.slot, 1);
  assert.equal(archipelago.islands[0].id, 'home');
  assert.equal(journey.arrive({ playerId: 'p1', name: 'Pat', position: { x: 0, y: 65, z: 0 } }).action, ArrivalAction.WAIT_FOR_HOME);

  runUntil(worker, env, () => built.length === 1);
  assert.deepEqual(built, ['home']);
  const arrival = journey.arrive({ playerId: 'p1', name: 'Pat', position: { x: 1, y: 65, z: -2 } });
  assert.equal(arrival.action, ArrivalAction.GO_HOME);
  assert.deepEqual(arrival.spawn, blueprintOf(archipelago, 'home').spawn);
  assert.equal(journey.arrive({ playerId: 'p1', name: 'Pat', position: arrival.spawn }).action, ArrivalAction.NONE);
  assert.deepEqual(env.reports[0], { event: 'run_start', name: 'Pat', mode: 'survival', run: 1 });
  assert.throws(() => journey.start({ playerId: 'p1', name: 'Pat', mode: PlayMode.SURVIVAL }), { code: 'run_already_active' });
});

test('the whole archipelago gets built, each island once, with every animal spawned once', () => {
  const env = fakePorts();
  const journey = createPlayerJourney(env.ports);
  const { archipelago } = journey.start({ playerId: 'p1', name: 'Pat', mode: PlayMode.SURVIVAL });
  const worker = createBuildWorker(env.ports);
  runUntil(worker, env, () => isComplete(env.ports.archipelagos.get(1)), 200000);
  const expectedEntities = islandsOf(archipelago).reduce((sum, island) => sum + blueprintOf(archipelago, island.id).steps.filter(step => step.op === 'entity').length, 0);
  assert.equal(env.world.entities.length, expectedEntities);
  assert.equal(env.loader.requested, null, 'area released after the last island');
  assert.equal(worker.tick(), 'idle');
  assert.ok(env.world.blocks.size > 5000);
  assert.ok([...env.world.blocks.values()].includes('minecraft:lava'));
});

test('a restart mid-island resumes from saved progress without respawning animals', () => {
  const env = fakePorts();
  const journey = createPlayerJourney(env.ports);
  const { archipelago } = journey.start({ playerId: 'p1', name: 'Pat', mode: PlayMode.SURVIVAL });
  const firstWorker = createBuildWorker(env.ports, { stepsPerTick: 37 });
  // Finish home, then stop partway through the next island (one with animals).
  runUntil(firstWorker, env, () => env.ports.archipelagos.get(1).islands[0].status === IslandStatus.BUILT);
  runUntil(firstWorker, env, () => (firstWorker.currentJob()?.index ?? 0) > 150);
  firstWorker.stop();
  const saved = env.ports.archipelagos.get(1).islands[1];
  assert.equal(saved.status, IslandStatus.BUILDING);
  assert.ok(saved.progress > 0);

  const secondWorker = createBuildWorker(env.ports, { stepsPerTick: 53 });
  runUntil(secondWorker, env, () => isComplete(env.ports.archipelagos.get(1)), 200000);
  const expectedEntities = islandsOf(archipelago).reduce((sum, island) => sum + blueprintOf(archipelago, island.id).steps.filter(step => step.op === 'entity').length, 0);
  assert.equal(env.world.entities.length, expectedEntities);
});

test('biome islands build slowly with a rest between them; a waiting home skips the rest', () => {
  const env = fakePorts();
  const journey = createPlayerJourney(env.ports);
  journey.start({ playerId: 'p1', name: 'Pat', mode: PlayMode.SURVIVAL });
  const built = [];
  const worker = createBuildWorker(env.ports, { stepsPerTick: 120, backgroundStepsPerTick: 24, restTicks: 100, onIslandBuilt: event => built.push(`${event.archipelago.slot}:${event.islandId}`) });
  runUntil(worker, env, () => built.length === 2);
  assert.deepEqual(built, ['1:home', `1:${env.ports.archipelagos.get(1).islands[1].id}`]);

  // Straight after a biome island the worker rests, writing nothing.
  const writes = env.world.writes;
  for (let index = 0; index < 50; index += 1) {
    env.advance();
    assert.equal(worker.tick(), 'resting');
  }
  assert.equal(env.world.writes, writes);

  // A second player's home is built at once, rest or not, at full speed.
  journey.start({ playerId: 'p2', name: 'Sam', mode: PlayMode.SURVIVAL });
  const ticks = runUntil(worker, env, () => built.includes('2:home'));
  assert.ok(ticks < 20, `home took ${ticks} ticks`);

  // A biome island never writes more than the background budget in one tick.
  for (let index = 0; index < 400; index += 1) {
    const before = env.world.writes;
    env.advance();
    worker.tick();
    assert.ok(env.world.writes - before <= 24);
  }
});

test('an unloaded chunk mid-write sends the worker back to waiting, then it finishes', () => {
  const env = fakePorts();
  createPlayerJourney(env.ports).start({ playerId: 'p1', name: 'Pat', mode: PlayMode.SURVIVAL });
  env.world.failAt = 200;
  const statuses = new Set();
  const worker = createBuildWorker(env.ports, { onIslandBuilt: () => statuses.add('built') });
  for (let index = 0; index < 400 && !statuses.has('built'); index += 1) {
    env.advance();
    statuses.add(worker.tick());
  }
  assert.ok(statuses.has('loading'));
  assert.ok(statuses.has('built'));
});

test('survival deaths keep the island; a hardcore death retires it and the next run gets a new slot', () => {
  const env = fakePorts();
  const journey = createPlayerJourney(env.ports);
  const modes = createPlayerMode(env.ports);
  const playTime = createPlayTime(env.ports);
  let day = 0;
  const playUntil = until => {
    for (; day < until; day = Math.min(until, day + 0.25)) {
      env.setDay(day);
      playTime.tick(['p1']);
    }
    env.setDay(until);
    playTime.tick(['p1']);
  };
  journey.start({ playerId: 'p1', name: 'Pat', mode: PlayMode.SURVIVAL });
  playTime.tick(['p1']);
  assert.equal(modes.died({ playerId: 'p1', name: 'Pat', cause: 'void' }).outcome, DeathOutcome.RESPAWN_HOME);

  playUntil(5.5);
  const upgraded = modes.goHardcore('p1');
  assert.equal(upgraded.mode, PlayMode.HARDCORE);
  assert.throws(() => modes.goHardcore('p1'), { code: 'mode_unchanged' });
  assert.throws(() => journey.homeFor('p1'), { code: 'hardcore_no_teleport' });

  playUntil(12.1);
  const death = modes.died({ playerId: 'p1', name: 'Pat', cause: 'void' });
  assert.equal(death.outcome, DeathOutcome.RETIRE_AND_RESTART);
  assert.equal(death.hardcoreDays, 7, '6.6 days played in Hardcore: its day 7');
  assert.equal(env.ports.archipelagos.get(1).retired, true);
  assert.equal(journey.arrive({ playerId: 'p1', name: 'Pat', position: { x: 0, y: 65, z: 0 } }).action, ArrivalAction.CHOOSE_MODE);
  const again = journey.start({ playerId: 'p1', name: 'Pat', mode: PlayMode.HARDCORE });
  assert.equal(again.profile.slot, 2);
  assert.equal(again.profile.runs, 2);

  const deathReport = env.reports.find(event => event.event === 'death' && event.mode === 'hardcore');
  assert.equal(deathReport.outcome, DeathOutcome.RETIRE_AND_RESTART);
  assert.equal(deathReport.hardcoreDays, 7);
});

test('the worker never builds a retired archipelago', () => {
  const env = fakePorts();
  const journey = createPlayerJourney(env.ports);
  journey.start({ playerId: 'p1', name: 'Pat', mode: PlayMode.HARDCORE });
  createPlayerMode(env.ports).died({ playerId: 'p1', name: 'Pat', cause: 'fall' });
  const worker = createBuildWorker(env.ports);
  for (let index = 0; index < 50; index += 1) {
    env.advance();
    assert.equal(worker.tick(), 'idle');
  }
  assert.equal(env.world.writes, 0);
});

test('settings save, milestones are awarded once and reported', () => {
  const env = fakePorts();
  const journey = createPlayerJourney(env.ports);
  const { archipelago } = journey.start({ playerId: 'p1', name: 'Pat', mode: PlayMode.SURVIVAL });
  assert.equal(createPlayerSettings(env.ports).save('p1', { showCoordinates: false }).showCoordinates, false);

  const published = [];
  const tracker = createMilestoneTracker({ ...env.ports, companionBus: { publish: (route, payload) => published.push({ route, payload }) } });
  const target = islandsOf(archipelago)[2];
  const centre = centreOf(archipelago);
  const position = { x: centre.x + target.offset.dx, y: centre.y + target.offset.dy + 1, z: centre.z + target.offset.dz };
  const first = tracker.check({ playerId: 'p1', position, itemIds: ['minecraft:iron_ingot'] });
  assert.deepEqual(first.map(m => m.id), [`visit:${target.themeId}`, 'item:iron_ingot']);
  assert.deepEqual(tracker.check({ playerId: 'p1', position, itemIds: ['minecraft:iron_ingot'] }), []);
  assert.equal(env.reports.filter(event => event.event === 'milestone').length, 2);
  // One milestone fact for the check that earned something, holding the run's milestones.
  assert.equal(published.length, 1);
  assert.equal(published[0].route, 'gumdum_skyblock:milestone_fact');
  assert.deepEqual(published[0].payload, { playerId: 'p1', run: 1, milestones: [`visit:${target.themeId}`, 'item:iron_ingot'] });
  const status = journey.status('p1');
  assert.equal(status.milestones, 2);
  assert.equal(status.islandDay, 1);
});

test('the lobby keeper waits for its area, writes the pad once, and reports ready', async () => {
  const { createLobbyKeeper } = await import('./lobby/lobby-keeper.js');
  const env = fakePorts();
  const keeper = createLobbyKeeper({ areaLoader: env.ports.areaLoader, blockWriter: env.ports.blockWriter, clock: env.ports.clock, log: env.ports.log });
  assert.equal(keeper.tick(), false);
  assert.equal(env.world.blocks.size, 0);
  let ready = false;
  for (let index = 0; index < 5 && !ready; index += 1) {
    env.advance();
    ready = keeper.tick();
  }
  assert.equal(ready, true);
  assert.equal(env.world.blocks.get('0,63,0'), 'minecraft:grass_block');
  assert.equal(env.world.blocks.get('-3,63,-3'), 'minecraft:stone');
  assert.equal(env.loader.releases, 0, 'the lobby stays loaded');
});

test('island days count only time played online, and an operator can set them from an estimate', () => {
  const env = fakePorts();
  const journey = createPlayerJourney(env.ports);
  const playTime = createPlayTime(env.ports);
  journey.start({ playerId: 'p1', name: 'Pat', mode: PlayMode.SURVIVAL });
  journey.start({ playerId: 'p2', name: 'Sam', mode: PlayMode.HARDCORE });
  const status = id => journey.status(id);
  assert.equal(status('p1').islandDay, 1);
  // Both online for two days, in steps of a minute's worth or so.
  for (let day = 0; day <= 2.0001; day += 0.05) {
    env.setDay(day);
    playTime.tick(['p1', 'p2']);
  }
  assert.equal(status('p1').islandDay, 3);
  assert.equal(status('p2').hardcoreDays, 3);
  // Pat leaves; ten days pass on the server with only Sam on.
  for (let day = 2.05; day <= 12.0001; day += 0.05) {
    env.setDay(day);
    playTime.tick(['p2']);
  }
  assert.equal(status('p1').islandDay, 3, 'nothing counted while Pat was away');
  assert.equal(status('p2').islandDay, 13);
  // Pat comes back: the first look only starts the count again.
  env.setDay(12.5);
  playTime.tick(['p1']);
  assert.equal(status('p1').profile.playedDays.toFixed(2), '2.00');
  // A clock moved forty days by a command counts as one day at most.
  env.setDay(52.5);
  playTime.tick(['p1']);
  assert.equal(status('p1').profile.playedDays.toFixed(2), '3.00');
  // Nobody but players with islands gains anything.
  playTime.tick(['stranger']);
  // The operator's estimate.
  assert.deepEqual(playTime.activeRuns().map(run => run.name).sort(), ['Pat', 'Sam']);
  assert.deepEqual(playTime.setDays({ name: 'sam', runDays: 6.4, hardcoreDays: 2.2 }), { name: 'Sam', islandDay: 7, hardcoreDays: 3 });
  assert.deepEqual(playTime.setDays({ name: 'Pat', runDays: 4, hardcoreDays: null }), { name: 'Pat', islandDay: 5, hardcoreDays: null });
  assert.throws(() => playTime.setDays({ name: 'Nobody', runDays: 1 }), { code: 'unknown_player' });
  assert.throws(() => playTime.setDays({ name: 'Pat', runDays: -1 }), { code: 'bad_days' });
});

test('a frog that grows up takes the colour of the island it grew up on', async () => {
  const { createFrogClimate } = await import('./frog-climate/frog-climate.js');
  const { slotCenter } = await import('../../domain/island-grid/archipelago-slots.js');
  const archipelago = normalizeArchipelago({ slot: 3, seed: 4242, ownerId: 'p1', islands: {} });
  assert.ok(archipelago, 'test archipelago');
  const climate = createFrogClimate({ archipelagos: { get: slot => (slot === 3 ? archipelago : null), save() {}, listUnfinished: () => [] } });
  const centre = centreOf(archipelago);
  const events = new Map();
  for (const island of islandsOf(archipelago)) {
    const at = { x: centre.x + island.offset.dx, y: centre.y + island.offset.dy + 1, z: centre.z + island.offset.dz };
    events.set(island.themeId, climate.eventForGrownFrog(at, 'minecraft:overworld'));
  }
  const expect = { mangrove_swamp: 'spawn_warm', desert: 'spawn_warm', savanna: 'spawn_warm', snowy_tundra: 'spawn_cold', ice_spikes: 'spawn_cold', swamp: null, plains: null, home: null };
  let checked = 0;
  for (const [themeId, event] of Object.entries(expect)) {
    if (events.has(themeId)) {
      assert.equal(events.get(themeId), event, themeId);
      checked += 1;
    }
  }
  assert.ok(checked >= 3, `checked ${checked} themes`);
  assert.equal(climate.eventForGrownFrog({ x: 0, y: 64, z: 0 }, 'minecraft:overworld'), null, 'lobby');
  assert.equal(climate.eventForGrownFrog(slotCenter(9), 'minecraft:overworld'), null, 'no archipelago there');
  assert.equal(climate.eventForGrownFrog(centre, 'minecraft:nether'), null, 'not the overworld');
});

test('sleeping alone wakes the sleeper with their night counted; a night everyone sleeps counts too', async () => {
  const { createPersonalSleep } = await import('./personal-sleep/personal-sleep.js');
  const { SLEEP_WAKE_AFTER_TICKS } = await import('../../domain/players/personal-sleep.js');
  const env = fakePorts();
  const journey = createPlayerJourney(env.ports);
  const playTime = createPlayTime(env.ports);
  const sleep = createPersonalSleep(env.ports);
  journey.start({ playerId: 'p1', name: 'Pat', mode: PlayMode.SURVIVAL });
  journey.start({ playerId: 'p2', name: 'Sam', mode: PlayMode.SURVIVAL });
  const status = id => journey.status(id);
  // Night falls on day 5 of the world; both have played 0.3 of a day.
  env.setDay(4.5);
  playTime.tick(['p1', 'p2']);
  env.setDay(4.8);
  playTime.tick(['p1', 'p2']);
  assert.equal(status('p1').islandDay, 1);
  // Pat gets into bed; Sam stays up.
  assert.deepEqual(sleep.tick([{ playerId: 'p1', sleeping: true }, { playerId: 'p2', sleeping: false }]), []);
  env.advance(SLEEP_WAKE_AFTER_TICKS - 10);
  assert.deepEqual(sleep.tick([{ playerId: 'p1', sleeping: true }, { playerId: 'p2', sleeping: false }]), []);
  env.advance(10);
  const [woken, ...others] = sleep.tick([{ playerId: 'p1', sleeping: true }, { playerId: 'p2', sleeping: false }]);
  assert.equal(others.length, 0);
  assert.deepEqual({ ...woken }, { playerId: 'p1', islandDay: 2, counted: true, nightTicks: 4800 });
  assert.equal(status('p1').islandDay, 2);
  assert.equal(status('p2').islandDay, 1);
  // The rest of the night counts for Sam, not for Pat; the morning counts for both.
  env.setDay(5.0);
  playTime.tick(['p1', 'p2']);
  assert.equal(status('p1').profile.playedDays.toFixed(2), '1.00');
  assert.equal(status('p2').profile.playedDays.toFixed(2), '0.50');
  env.setDay(5.25);
  playTime.tick(['p1', 'p2']);
  assert.equal(status('p1').profile.playedDays.toFixed(2), '1.25');
  // Pat back in bed the same night (the next night here is a new one): one night, one new day.
  env.setDay(5.6);
  playTime.tick(['p1', 'p2']);
  sleep.tick([{ playerId: 'p1', sleeping: false }, { playerId: 'p2', sleeping: false }]);
  sleep.tick([{ playerId: 'p1', sleeping: true }, { playerId: 'p2', sleeping: false }]);
  env.advance(SLEEP_WAKE_AFTER_TICKS);
  assert.equal(sleep.tick([{ playerId: 'p1', sleeping: true }, { playerId: 'p2', sleeping: false }])[0].counted, true);
  assert.equal(status('p1').islandDay, 3);
  sleep.tick([{ playerId: 'p1', sleeping: false }, { playerId: 'p2', sleeping: false }]);
  sleep.tick([{ playerId: 'p1', sleeping: true }, { playerId: 'p2', sleeping: false }]);
  env.advance(SLEEP_WAKE_AFTER_TICKS);
  const again = sleep.tick([{ playerId: 'p1', sleeping: true }, { playerId: 'p2', sleeping: false }])[0];
  assert.equal(again.counted, false);
  assert.equal(status('p1').islandDay, 3, 'a second sleep the same night adds nothing');
  // Everyone in bed: nobody is woken alone; the game skips the night and both move on a day.
  env.setDay(6.7);
  playTime.tick(['p1', 'p2']);
  sleep.tick([{ playerId: 'p1', sleeping: false }, { playerId: 'p2', sleeping: false }]);
  const samBefore = status('p2').islandDay;
  sleep.tick([{ playerId: 'p1', sleeping: true }, { playerId: 'p2', sleeping: true }]);
  env.advance(SLEEP_WAKE_AFTER_TICKS * 2);
  assert.deepEqual(sleep.tick([{ playerId: 'p1', sleeping: true }, { playerId: 'p2', sleeping: true }]), []);
  env.setDay(7.0);
  playTime.tick(['p1', 'p2']);
  sleep.tick([{ playerId: 'p1', sleeping: false }, { playerId: 'p2', sleeping: false }]);
  assert.equal(status('p2').islandDay, samBefore + 1);
  // Nobody without islands is put to bed or woken.
  sleep.tick([{ playerId: 'stranger', sleeping: true }]);
  env.advance(SLEEP_WAKE_AFTER_TICKS);
  assert.deepEqual(sleep.tick([{ playerId: 'stranger', sleeping: true }, { playerId: 'p1', sleeping: false }]), []);
});
