// Composition root and pack entry point: builds the adapters, wires them into the use cases,
// and starts the background loops once the world has loaded.
import { world, system, BlockVolume, ItemStack, ItemLockMode, CommandPermissionLevel, CustomCommandStatus } from '@minecraft/server';
import { ActionFormData, ModalFormData, MessageFormData } from '@minecraft/server-ui';

import { ADDON_VERSION } from './version.js';
import { createJsonStore } from '../../infrastructure/persistence/dynamic-properties/json-store.js';
import { createProfileRepository, createArchipelagoRepository, createSlotCounter, createTouchedAreaRepository } from '../../infrastructure/persistence/dynamic-properties/repositories.js';
import { createTickingAreaLoader } from '../../infrastructure/chunk-loading/ticking-area-loader.js';
import { createBlockWriter } from '../../infrastructure/bedrock/world/block-writer.js';
import { createWorldClock, createRealTime } from '../../infrastructure/bedrock/world/world-clock.js';
import { createCreatureSweeper } from '../../infrastructure/bedrock/world/creature-sweeper.js';
import { createPlayerGateway, createPresence } from '../../infrastructure/bedrock/players/player-gateway.js';
import { createFreshStart } from '../../infrastructure/bedrock/players/fresh-start.js';
import { createRealmBookInventory } from '../../infrastructure/bedrock/players/realm-book-inventory.js';
import { createConsoleReporter, createConsoleLog } from '../../infrastructure/server/report-line.js';
import { createCompanionBus } from '../../infrastructure/bedrock/script-events/companion-bus.js';
import { createFactFeed } from '../../application/use-cases/companion-facts/fact-feed.js';
import { createPlayerJourney, ArrivalAction, LOBBY_RADIUS } from '../../application/use-cases/first-join/player-journey.js';
import { createBuildWorker } from '../../application/use-cases/island-build/build-worker.js';
import { createLobbyKeeper } from '../../application/use-cases/lobby/lobby-keeper.js';
import { createPlayerMode } from '../../application/use-cases/player-mode/player-mode.js';
import { createPlayTime } from '../../application/use-cases/play-time/play-time.js';
import { createPlayerSettings, createMilestoneTracker } from '../../application/use-cases/player-settings/player-settings.js';
import { killerOf } from '../messages/killer-label.js';
import { createFrogClimate } from '../../application/use-cases/frog-climate/frog-climate.js';
import { createIslandPurger } from '../../application/use-cases/island-reset/island-purger.js';
import { createTouchTracker } from '../../application/use-cases/island-reset/touch-tracker.js';
import { blueprintOf } from '../../application/services/archipelago-geometry.js';
import { isComplete, retire, expireArchive, isCleared } from '../../domain/ownership/archipelago.js';
import { normalizeSettings, updateIntervalTicks } from '../../domain/players/player-settings.js';
import { DeathOutcome, PlayMode } from '../../domain/players/play-mode.js';
import { LOBBY_SPAWN, LOBBY_SPAWN_RADIUS } from '../../domain/protection/lobby.js';
import { ALL_ISLANDS_MILESTONE } from '../../domain/players/milestones.js';
import { createFormRunner } from '../forms/form-runner.js';
import { createRealmBookForms } from '../forms/realm-book-forms.js';
import { createModuleRegistry } from '../realm-book/module-registry.js';
import { createHudSegments } from '../hud/hud-segments.js';
import { registerEvents } from '../events/register-events.js';
import { registerCommands } from '../commands/register-commands.js';
import { say, hudText, nameTagFor, deathAnnouncement, HARDCORE_MARK } from '../messages/texts.js';

const log = createConsoleLog();
const PURGE_AREA_NAME = 'skyblock_purge';
// Clearing runs one chunk every few ticks so it never competes with players for server time.
const PURGE_EVERY_TICKS = 4;
const PLAY_TIME_TICKS = 1200; // one look a minute
let runtime = null;

registerCommands({ system, CommandPermissionLevel, CustomCommandStatus, getRuntime: () => runtime });

world.afterEvents.worldLoad.subscribe(() => {
  try {
    runtime = createRuntime();
    registerEvents({ world, system, runtime });
    startLoops(runtime);
    log.info(`Gumdum Skyblock ${ADDON_VERSION} ready.`);
  } catch (error) {
    log.warn(`Startup failed: ${error?.stack ?? error}`);
  }
});

function inLobby(player) {
  return player.dimension.id === 'minecraft:overworld' && Math.hypot(player.location.x, player.location.z) <= LOBBY_RADIUS;
}

function createRuntime() {
  const overworld = world.getDimension('overworld');
  const store = createJsonStore({ world, log });
  const archipelagos = createArchipelagoRepository(store, log);
  const ports = {
    profiles: createProfileRepository(store),
    archipelagos,
    slots: createSlotCounter(store, archipelagos),
    areaLoader: createTickingAreaLoader({ dimension: overworld, log }),
    blockWriter: createBlockWriter({ dimension: overworld, BlockVolume, log }),
    players: createPlayerGateway({ world, overworld, log }),
    clock: createWorldClock({ world, system }),
    reporter: createConsoleReporter(),
    companionBus: createCompanionBus({ system, log }),
    time: createRealTime(),
    touchedAreas: createTouchedAreaRepository(store, log),
    purgeLoader: createTickingAreaLoader({ dimension: overworld, log, name: PURGE_AREA_NAME }),
    creatures: createCreatureSweeper({ dimension: overworld, log }),
    presence: createPresence({ world }),
    log,
  };
  // Build and clearing areas left over from before a restart are dropped; they are requested again.
  ports.areaLoader.release();
  ports.purgeLoader.release();
  const lobby = createLobbyKeeper({
    areaLoader: createTickingAreaLoader({ dimension: overworld, log, name: 'skyblock_spawn' }),
    blockWriter: ports.blockWriter,
    clock: ports.clock,
    log,
  });
  try {
    world.setDefaultSpawnLocation({ x: 0, y: 64, z: 0 });
    if (world.gameRules.spawnRadius !== LOBBY_SPAWN_RADIUS) {
      world.gameRules.spawnRadius = LOBBY_SPAWN_RADIUS;
      log.info(`Set the spawnradius game rule to ${LOBBY_SPAWN_RADIUS} so new players land on the lobby pad.`);
    }
  } catch (error) {
    log.warn(`Could not set the world spawn: ${error}`);
  }

  const gateway = ports.players;
  const book = createRealmBookInventory({ ItemStack, ItemLockMode });
  const journey = createPlayerJourney(ports);
  // The player's Realm Book, in the colour of their mode (red Hardcore, green Survival).
  function ensureBook(player) {
    const status = journey.status(player.id);
    return book.ensure(player, status.active ? status.mode : null);
  }
  const modes = createPlayerMode(ports);
  const settings = createPlayerSettings(ports);
  const milestones = createMilestoneTracker(ports);
  const frogClimate = createFrogClimate(ports);
  const playTime = createPlayTime(ports);
  const touches = createTouchTracker(ports);
  const freshStart = createFreshStart({ log });
  const { min: minY, max: heightLimit } = overworld.heightRange;
  const purger = createIslandPurger(ports, { heightRange: { minY, maxY: heightLimit - 1 } });
  const registry = createModuleRegistry({ system, version: ADDON_VERSION, log });
  const formRunner = createFormRunner({ system, log });
  // Companion add-ons (gumdum_skyblock_<name>) learn about players and islands from these facts.
  const facts = createFactFeed(ports);
  const hudSegments = createHudSegments();

  function sendHome(player, spawn, text) {
    gateway.teleport(player.id, spawn);
    gateway.setSpawnPoint(player.id, spawn);
    player.sendMessage(say(text));
  }

  function toLobby(player) {
    gateway.setSpawnPoint(player.id, LOBBY_SPAWN);
    if (!inLobby(player)) {
      gateway.teleport(player.id, LOBBY_SPAWN);
    }
  }

  const worker = createBuildWorker(ports, {
    onIslandBuilt: ({ archipelago, islandId, blueprint }) => {
      const owner = gateway.find(archipelago.ownerId);
      if (!owner) {
        return;
      }
      if (islandId === 'home') {
        if (inLobby(owner)) {
          sendHome(owner, blueprint.spawn, '§aWelcome home!§r Your biome islands will appear around you over the next few minutes.');
        }
      } else if (isComplete(archipelago)) {
        owner.sendMessage(say(`§aAll ${archipelago.islands.length - 1} biome islands are ready.§r Happy bridging!`));
      }
    },
  });

  function onModeChosen(player, mode) {
    try {
      const { archipelago } = journey.start({ playerId: player.id, name: player.name, mode });
      ensureBook(player);
      facts.publishArchipelago(archipelago.slot);
      facts.publishPlayer(player.id);
      toLobby(player);
      player.sendMessage(say(`${mode === PlayMode.HARDCORE ? `§c${HARDCORE_MARK} Hardcore§r` : '§aSurvival§r'} it is. Building your home island…`));
      if (mode === PlayMode.HARDCORE) {
        world.sendMessage(say(`§c${HARDCORE_MARK} ${player.name}§r is starting a Hardcore run. Good luck!`));
      }
    } catch (error) {
      player.sendMessage(say(`§c${error.message}`));
    }
  }

  function onHardcore(player) {
    try {
      modes.goHardcore(player.id);
      ensureBook(player);
      facts.publishPlayer(player.id);
      player.sendMessage(say(`§c${HARDCORE_MARK} You are Hardcore now.§r One life. Make it count.`));
      world.sendMessage(say(`§c${HARDCORE_MARK} ${player.name}§r just went Hardcore!`));
    } catch (error) {
      player.sendMessage(say(`§c${error.message}`));
    }
  }

  function onStartOver(player) {
    try {
      const { retiredSlot } = modes.startOver(player.id);
      freshStart.wipe(player);
      ensureBook(player);
      if (retiredSlot !== null) {
        facts.publishArchipelago(retiredSlot);
      }
      facts.publishPlayer(player.id);
      toLobby(player);
      player.sendMessage(say('§aA fresh start.§r Your old islands are retired and locked. Pick how you want to play.'));
      world.sendMessage(say(`§e${player.name}§r is starting over on brand-new islands.`));
      forms.openWelcome(player);
    } catch (error) {
      player.sendMessage(say(`§c${error.message}`));
    }
  }

  function goHome(player) {
    try {
      const spawn = journey.homeFor(player.id);
      gateway.teleport(player.id, spawn);
      player.sendMessage(say('Home sweet home.'));
    } catch (error) {
      player.sendMessage(say(`§c${error.message}`));
    }
  }

  const forms = createRealmBookForms({
    ui: { ActionFormData, ModalFormData, MessageFormData },
    forms: formRunner,
    system,
    journey,
    modes,
    settings,
    registry,
    onModeChosen,
    onGoHome: goHome,
    onHardcore,
    onStartOver,
    log,
  });

  const arrival = {
    handle(player, { initialSpawn }) {
      const result = journey.arrive({
        playerId: player.id,
        name: player.name,
        position: player.dimension.id === 'minecraft:overworld' ? player.location : null,
      });
      if (result.action === ArrivalAction.CHOOSE_MODE) {
        toLobby(player);
        forms.openWelcome(player);
      } else if (result.action === ArrivalAction.WAIT_FOR_HOME) {
        toLobby(player);
        player.sendMessage(say('Your home island is still being built. Hang tight on the lobby pad.'));
      } else if (result.action === ArrivalAction.GO_HOME) {
        sendHome(player, result.spawn, initialSpawn ? 'Welcome back.' : 'Back home.');
      }
      facts.publishPlayer(player.id);
    },
  };

  const deaths = {
    handle(player, damageSource) {
      const slotBefore = journey.status(player.id).profile?.slot ?? null;
      const result = modes.died({
        playerId: player.id,
        name: player.name,
        cause: damageSource?.cause ?? 'unknown',
        ...killerOf(damageSource),
      });
      if (result.outcome === DeathOutcome.RETIRE_AND_RESTART) {
        // The old archipelago is retired; respawn in the lobby to choose a new run.
        gateway.setSpawnPoint(player.id, LOBBY_SPAWN);
        const text = deathAnnouncement({ name: player.name, outcome: result.outcome, hardcoreDays: result.hardcoreDays });
        if (text) {
          world.sendMessage(text);
        }
        if (slotBefore !== null) {
          facts.publishArchipelago(slotBefore);
        }
        facts.publishPlayer(player.id);
      }
    },
  };

  const operator = {
    handle(id, message) {
      if (id === 'skyblock:status') {
        const job = worker.currentJob();
        const unfinished = archipelagos.listUnfinished();
        const all = archipelagos.all();
        const waiting = all.filter(archipelago => archipelago.retired && !isCleared(archipelago)).length;
        const clearing = purger.currentJob();
        log.info(`status: ${all.length} archipelagos, ${unfinished.length} still building; job ${job ? `${job.islandId}@${job.slot} ${job.phase} ${job.index}/${job.total}` : 'none'}; retired awaiting clearing ${waiting}; clearing ${clearing ? `${clearing.slot} ${clearing.phase} ${clearing.index}/${clearing.total}` : 'none'}; paused=${paused}`);
      } else if (id === 'skyblock:debug-build') {
        const { archipelago } = journey.start({ playerId: `operator-test-${system.currentTick}`, name: 'Build Test', mode: PlayMode.SURVIVAL, announce: false });
        facts.publishArchipelago(archipelago.slot);
        log.info(`debug-build: test archipelago in slot ${archipelago.slot}`);
      } else if (id === 'skyblock:debug-retire') {
        const archipelago = archipelagos.get(Number(message));
        if (archipelago && archipelago.ownerId.startsWith('operator-test-')) {
          archipelagos.save(retire(archipelago, ports.time.now()));
          facts.publishArchipelago(archipelago.slot);
          log.info(`debug-retire: slot ${archipelago.slot} retired`);
        } else {
          log.warn(`debug-retire: slot ${message} is not an operator test archipelago`);
        }
      } else if (id === 'skyblock:debug-purge') {
        // Ends the archive period of a retired operator test archipelago so clearing starts now.
        const archipelago = archipelagos.get(Number(message));
        if (archipelago && archipelago.retired && archipelago.ownerId.startsWith('operator-test-')) {
          archipelagos.save(expireArchive(archipelago, ports.time.now()));
          log.info(`debug-purge: slot ${archipelago.slot} will be cleared when island building is idle`);
        } else {
          log.warn(`debug-purge: slot ${message} is not a retired operator test archipelago`);
        }
      } else if (id === 'skyblock:islands') {
        const archipelago = archipelagos.get(Number(message));
        if (!archipelago) {
          log.warn(`islands: no archipelago in slot ${message}`);
          return;
        }
        for (const island of archipelago.islands) {
          const blueprint = blueprintOf(archipelago, island.id);
          const { x, y, z } = blueprint.spawn;
          log.info(`islands: ${archipelago.slot} ${island.id} ${island.status} spawn=${Math.floor(x)},${y},${Math.floor(z)} bounds=${blueprint.bounds.min.x},${blueprint.bounds.min.z}..${blueprint.bounds.max.x},${blueprint.bounds.max.z}`);
        }
      } else if (id === 'skyblock:days') {
        const runs = playTime.activeRuns();
        log.info(`days: ${runs.length} active runs`);
        for (const run of runs) {
          log.info(`days: ${run.name} ${run.mode} played=${run.playedDays.toFixed(2)} islandDay=${run.islandDay} hardcoreDays=${run.hardcoreDays ?? '-'}`);
        }
      } else if (id === 'skyblock:set-days') {
        // name|runDays|hardcoreDays (the last optional): days played, estimated from the join log.
        const [name, runDays, hardcoreDays] = message.split('|');
        try {
          const set = playTime.setDays({ name, runDays: Number(runDays), hardcoreDays: hardcoreDays === undefined || hardcoreDays === '' ? null : Number(hardcoreDays) });
          log.info(`set-days: ${set.name} islandDay=${set.islandDay} hardcoreDays=${set.hardcoreDays ?? '-'}`);
        } catch (error) {
          log.warn(`set-days: ${error.message ?? error}`);
        }
      } else if (id === 'skyblock:pause' || id === 'skyblock:resume') {
        paused = id === 'skyblock:pause';
        if (paused) {
          worker.stop();
          purger.stop();
        }
        log.info(`island building and clearing ${paused ? 'paused' : 'resumed'}`);
      } else {
        log.warn(`Unknown operator event ${id}`);
      }
    },
  };

  let paused = false;
  const hudState = new Map();

  return {
    book, registry, forms, arrival, deaths, operator, journey, milestones, worker, purger, touches, gateway, log, lobby,
    playTime,
    frogClimate,
    ensureBook,
    goHome,
    facts,
    hudSegments,
    publishAllFacts: () => facts.publishAll(world.getPlayers().map(player => player.id)),
    isPaused: () => paused,
    hudState,
    forget: playerId => {
      hudState.delete(playerId);
      hudSegments.forget(playerId);
    },
  };
}

function startLoops(runtime) {
  const { worker, purger, touches, journey, milestones, gateway, registry, hudState, hudSegments, log, lobby, playTime } = runtime;

  runtime.publishAllFacts();
  registry.requestDiscovery();
  registry.announce();
  system.runInterval(() => registry.announce(), 600);

  let lobbyReady = false;
  system.runInterval(() => {
    if (!lobbyReady) {
      lobbyReady = lobby.tick();
      return;
    }
    if (runtime.isPaused()) {
      return;
    }
    let building = 'idle';
    try {
      building = worker.tick();
    } catch (error) {
      log.warn(`Build worker error: ${error?.stack ?? error}`);
      worker.stop();
    }
    // Retired islands are cleared only while no island is being built.
    try {
      if (building !== 'idle') {
        if (purger.currentJob()) {
          purger.stop();
        }
      } else if (system.currentTick % PURGE_EVERY_TICKS === 0) {
        purger.tick();
      }
    } catch (error) {
      log.warn(`Island clearing error: ${error?.stack ?? error}`);
      purger.stop();
    }
  }, 1);

  // Island days count only while a player is online: once a minute, the time since the last look.
  system.runInterval(() => {
    try {
      playTime.tick(world.getPlayers().map(player => player.id));
    } catch (error) {
      log.warn(`Play time: ${error}`);
    }
  }, PLAY_TIME_TICKS);

  // On-screen display, name tags, and the lobby building indicator.
  system.runInterval(() => {
    const now = system.currentTick;
    for (const player of world.getPlayers()) {
      try {
        const status = journey.status(player.id);
        const settings = normalizeSettings(status.profile?.settings);
        const state = hudState.get(player.id) ?? { lastTick: -9999, lastText: '' };
        gateway.nameTag(player, nameTagFor(player.name, status.active ? status.mode : null));
        let buildProgress = null;
        const job = worker.currentJob();
        if (status.active && job && job.slot === status.profile.slot && job.islandId === 'home') {
          buildProgress = Math.floor((job.index / Math.max(1, job.total)) * 100);
        }
        if (now - state.lastTick < updateIntervalTicks(settings) && buildProgress === null) {
          continue;
        }
        const extras = hudSegments.textsFor(player.id, now);
        const text = hudText({ settings, location: player.location, dimensionId: player.dimension.id, status, buildProgress, extras });
        if (text || state.lastText) {
          gateway.actionBar(player, text);
        }
        hudState.set(player.id, { lastTick: now, lastText: text });
      } catch (error) {
        log.warn(`HUD error for ${player.name}: ${error}`);
      }
    }
  }, 10);

  // Milestones: where players stand and what they carry.
  system.runInterval(() => {
    for (const player of world.getPlayers()) {
      try {
        const itemIds = new Set();
        const inventory = player.getComponent('minecraft:inventory')?.container;
        for (let slot = 0; inventory && slot < inventory.size; slot += 1) {
          const item = inventory.getItem(slot);
          if (item) {
            itemIds.add(item.typeId);
          }
        }
        const position = player.dimension.id === 'minecraft:overworld' ? player.location : null;
        if (position && player.isOnGround) {
          // Standing on something away from the generated islands marks that chunk for clearing later.
          touches.record({ position, dimensionId: player.dimension.id });
        }
        for (const milestone of milestones.check({ playerId: player.id, position, itemIds: [...itemIds] })) {
          player.sendMessage(say(`§6🏆 Milestone:§r ${milestone.title}`));
          if (milestone.id === ALL_ISLANDS_MILESTONE || milestone.id.startsWith('hardcore:')) {
            world.sendMessage(say(`§6🏆 ${player.name}§r ${milestone.title.charAt(0).toLowerCase()}${milestone.title.slice(1)}!`));
          }
        }
      } catch (error) {
        log.warn(`Milestone check failed for ${player.name}: ${error}`);
      }
    }
  }, 40);
}
