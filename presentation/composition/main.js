// Composition root and pack entry point: builds the adapters, wires them into the use cases,
// and starts the background loops once the world has loaded.
import { world, system, BlockPermutation, BlockVolume, GameMode, ItemStack, ItemLockMode, CommandPermissionLevel, CustomCommandStatus } from '@minecraft/server';
import { ActionFormData, ModalFormData, MessageFormData } from '@minecraft/server-ui';

import { ADDON_VERSION } from './version.js';
import { createJsonStore } from '../../infrastructure/persistence/dynamic-properties/json-store.js';
import { createProfileRepository, createArchipelagoRepository, createSlotCounter, createTouchedAreaRepository } from '../../infrastructure/persistence/dynamic-properties/repositories.js';
import { createTickingAreaLoader } from '../../infrastructure/chunk-loading/ticking-area-loader.js';
import { createBlockWriter } from '../../infrastructure/bedrock/world/block-writer.js';
import { createBlockReader } from '../../infrastructure/bedrock/world/block-reader.js';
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
import { createPersonalSleep } from '../../application/use-cases/personal-sleep/personal-sleep.js';
import { createSleepGateway } from '../../infrastructure/bedrock/players/sleep-gateway.js';
import { EVERYONE_SLEEPS_PERCENT } from '../../domain/players/personal-sleep.js';
import { createPlayerSettings, createMilestoneTracker } from '../../application/use-cases/player-settings/player-settings.js';
import { killerOf } from '../messages/killer-label.js';
import { createFrogClimate } from '../../application/use-cases/frog-climate/frog-climate.js';
import { createIslandWildlife } from '../../application/use-cases/island-wildlife/island-wildlife.js';
import { createHardcoreViewing } from '../../application/use-cases/hardcore-viewing/hardcore-viewing.js';
import { createViewerRepository } from '../../infrastructure/persistence/dynamic-properties/viewer-repository.js';
import { createWildlifeWorld } from '../../infrastructure/bedrock/world/wildlife-gateway.js';
import { WILDLIFE } from '../../domain/islands/island-wildlife.js';
import { createRandom } from '../../domain/shared/value-objects/seeded-random.js';
import { createIslandPurger } from '../../application/use-cases/island-reset/island-purger.js';
import { createTouchTracker } from '../../application/use-cases/island-reset/touch-tracker.js';
import { createIslandUpgrade } from '../../application/use-cases/island-upgrade/island-upgrade.js';
import { blueprintOf, homeSpawnOf } from '../../application/services/archipelago-geometry.js';
import { createLandingQueue } from '../../application/services/landing-queue.js';
import { createHomeLanding, HomeLanding } from '../../application/use-cases/home-pad/home-landing.js';
import { LANDING_REACH, cellOf, isSafeLanding, padUnder } from '../../domain/islands/home-pad.js';
import { createTickWatch } from '../../application/services/tick-watch.js';
import { createMainSheets } from '../../application/use-cases/player-sheets/main-sheets.js';
import { readLiveState } from '../../infrastructure/bedrock/players/equipment-reader.js';
import { gearOf } from '../../domain/player-sheets/gear.js';
import { scheduleSheets } from '../events/sheet-schedule.js';
import { isComplete, isHomeBuilt, retire, expireArchive, isCleared } from '../../domain/ownership/archipelago.js';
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
import { say, hudText, nameTagFor, deathAnnouncement, HARDCORE_MARK, wakeMessage, WAKE_HUD_TEXT } from '../messages/texts.js';

const log = createConsoleLog();
const PURGE_AREA_NAME = 'skyblock_purge';
// Loads the blocks round a home pad far from every player before anyone lands on it.
const LANDING_AREA_NAME = 'skyblock_landing';
// How long a respawn waits for the blocks round it to load before it is left be (two seconds).
const RESCUE_WAIT_TICKS = 40;
// Clearing runs one chunk every few ticks so it never competes with players for server time.
const PURGE_EVERY_TICKS = 4;
const PLAY_TIME_TICKS = 1200; // one look a minute
const DOUBLE_CROUCH_TICKS = 12; // two crouches within 0.6 s
const SLEEP_CHECK_TICKS = 10; // who is in bed, twice a second
const SLEEP_WAKE_DELAY_TICKS = 12; // out of bed while the screen is black
const SLEEP_MESSAGE_DELAY_TICKS = 40; // the message once the screen is clear
let runtime = null;

registerCommands({ system, CommandPermissionLevel, CustomCommandStatus, getRuntime: () => runtime });

world.afterEvents.worldLoad.subscribe(() => {
  try {
    runtime = createRuntime();
    registerEvents({ world, system, runtime });
    startLoops(runtime);
    // Score sheets for gumdum.com, as report lines the Skyblock Herald turns into the players file.
    scheduleSheets({ world, system, publisher: runtime.sheets, log, live: runtime.sheetLive, seen: playerId => runtime.sheets.seen(playerId) });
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
    blockWriter: createBlockWriter({ dimension: overworld, BlockVolume, BlockPermutation, log }),
    players: createPlayerGateway({ world, overworld, log }),
    clock: createWorldClock({ world, system }),
    reporter: createConsoleReporter(),
    companionBus: createCompanionBus({ system, log }),
    time: createRealTime(),
    touchedAreas: createTouchedAreaRepository(store, log),
    purgeLoader: createTickingAreaLoader({ dimension: overworld, log, name: PURGE_AREA_NAME }),
    creatures: createCreatureSweeper({ dimension: overworld, log }),
    presence: createPresence({ world }),
    blockReader: createBlockReader({ dimension: overworld }),
    log,
  };
  const landingLoader = createTickingAreaLoader({ dimension: overworld, log, name: LANDING_AREA_NAME });
  // Build, clearing, and landing areas left over from before a restart are dropped; they are
  // requested again.
  ports.areaLoader.release();
  ports.purgeLoader.release();
  landingLoader.release();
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
  // Each player sleeps for themselves: the game skips a night only when everyone is asleep.
  try {
    if (world.gameRules.playersSleepingPercentage !== EVERYONE_SLEEPS_PERCENT) {
      world.gameRules.playersSleepingPercentage = EVERYONE_SLEEPS_PERCENT;
      log.info(`Set the playerssleepingpercentage game rule to ${EVERYONE_SLEEPS_PERCENT}: a player who sleeps alone is woken with their own night counted.`);
    }
  } catch (error) {
    log.warn(`Could not set the playerssleepingpercentage game rule: ${error}`);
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
  const viewing = createHardcoreViewing({ ...ports, viewers: createViewerRepository(store, log) });
  const wildlife = createIslandWildlife({ ...ports, wildlifeWorld: createWildlifeWorld({ world, log }), random: createRandom(Date.now() >>> 0) });
  const playTime = createPlayTime(ports);
  const islandUpgrade = createIslandUpgrade(ports, { blueprintOf });
  const personalSleep = createPersonalSleep(ports);
  const sleeper = createSleepGateway({ log });
  const touches = createTouchTracker(ports);
  const freshStart = createFreshStart({ log });
  const { min: minY, max: heightLimit } = overworld.heightRange;
  const purger = createIslandPurger(ports, { heightRange: { minY, maxY: heightLimit - 1 } });
  const registry = createModuleRegistry({ system, version: ADDON_VERSION, log });
  const formRunner = createFormRunner({ system, log });
  // Companion add-ons (gumdum_skyblock_<name>) learn about players and islands from these facts.
  const facts = createFactFeed(ports);
  const hudSegments = createHudSegments();
  // The player's score sheet for gumdum.com: level and gear are read while they are here.
  const sheets = createMainSheets(ports);
  const sheetLive = {
    read(player) {
      const state = readLiveState(player);
      return { xpLevel: state.xpLevel, gear: gearOf(state.slots) };
    },
  };
  function reportSheet(player) {
    try {
      sheets.report(player.id, sheetLive.read(player));
    } catch (error) {
      log.warn(`Could not report ${player.name}'s score sheet: ${error}`);
    }
  }

  // Home onto the home pad (domain/islands/home-pad.js), never blind: the blocks round it are read
  // first, so a cobblestone generator built over the spawn cannot fry anyone (Gumdum, 2026-12-10).
  const landing = createLandingQueue({ areaLoader: landingLoader, blockReader: ports.blockReader, now: () => system.currentTick, log });
  const homeLanding = createHomeLanding(ports, { landing });
  const PAD_NOTE = '§7The bedrock block is your home pad: My Island, your respawn point, and visitors\' warps land there. Keep it clear.';
  function landingText(result, text) {
    switch (result.outcome) {
      case HomeLanding.ON_PAD:
        return result.padPlaced ? `${text} ${PAD_NOTE}` : text;
      case HomeLanding.NEW_PAD:
        return `${text} §7Your spawn spot was built over, so your home pad is here instead. ${PAD_NOTE}`;
      case HomeLanding.BESIDE_PAD:
        return `${text} §eYour home pad (the bedrock block) is covered or has lava or fire beside it, so you landed next to it. Clear it to land on it again.`;
      case HomeLanding.TIMEOUT:
        return '§cYour home island did not load in time. Try again in a moment.';
      default:
        return '§cYour home pad (the bedrock block) is covered and there is no safe spot near it, so you were not moved. Clear the blocks round it.';
    }
  }

  // setSpawn: the landing spot becomes the respawn point too.
  function sendHome(player, slot, text, { setSpawn = true } = {}) {
    homeLanding.land({
      playerId: player.id,
      slot,
      done: result => {
        if (!player.isValid) {
          return;
        }
        if (result.spot) {
          gateway.teleport(player.id, result.spot);
          if (setSpawn) {
            gateway.setSpawnPoint(player.id, result.spot);
          }
        }
        if (result.padPlaced) {
          facts.publishArchipelago(slot);
          log.info(`Home pad for slot ${slot} placed at ${result.spot.x - 0.5},${result.spot.y - 1},${result.spot.z - 0.5} (${result.outcome}).`);
        }
        player.sendMessage(say(landingText(result, text)));
      },
    });
  }

  // A respawn at the home pad, or at the planned spawn an older respawn point still names, that
  // would stand in lava or inside a block goes through a landing instead. A bed elsewhere is left be.
  // A player who died far from home respawns before the chunks there have loaded (seen on a
  // throwaway server: the blocks read as unknown on the next tick, and the player burned), so an
  // unknown spot is looked at again every tick until it can be read, for up to RESCUE_WAIT_TICKS.
  function rescueRespawn(player, waited = 0) {
    const { profile } = journey.status(player.id);
    const archipelago = profile?.slot ? archipelagos.get(profile.slot) : null;
    if (!archipelago || archipelago.retired || !isHomeBuilt(archipelago) || player.dimension.id !== 'minecraft:overworld') {
      return;
    }
    const { x, z } = player.location;
    const pads = [homeLanding.padOf(archipelago.slot), padUnder(homeSpawnOf(archipelago))];
    if (!pads.some(pad => Math.hypot(x - (pad.x + 0.5), z - (pad.z + 0.5)) <= LANDING_REACH + 1)) {
      return;
    }
    const safe = isSafeLanding(position => cellOf(ports.blockReader.typeAt(position)), padUnder(player.location));
    if (safe === false) {
      sendHome(player, archipelago.slot, '§7Your respawn point was not safe, so you were moved.');
    } else if (safe === null && waited < RESCUE_WAIT_TICKS) {
      system.runTimeout(() => player.isValid && rescueRespawn(player, waited + 1), 1);
    }
  }

  function toLobby(player) {
    gateway.setSpawnPoint(player.id, LOBBY_SPAWN);
    if (!inLobby(player)) {
      gateway.teleport(player.id, LOBBY_SPAWN);
    }
  }

  const worker = createBuildWorker(ports, {
    onIslandBuilt: ({ archipelago, islandId }) => {
      if (islandId === 'home') {
        // Teams can land visitors' warps on the new home pad now.
        facts.publishArchipelago(archipelago.slot);
      }
      const owner = gateway.find(archipelago.ownerId);
      if (!owner) {
        return;
      }
      if (islandId === 'home') {
        if (inLobby(owner)) {
          sendHome(owner, archipelago.slot, '§aWelcome home!§r Your biome islands will appear around you over the next few minutes.');
        }
      } else if (isComplete(archipelago)) {
        owner.sendMessage(say(`§aAll ${archipelago.islands.length - 1} biome islands are ready.§r Happy bridging!`));
      }
    },
  });

  function onModeChosen(player, mode) {
    try {
      const { archipelago } = journey.start({ playerId: player.id, name: player.name, mode });
      // A new run ends view-only (or the offer of it): back to playing.
      if (viewing.end(player.id)) {
        player.setGameMode(GameMode.Survival);
      }
      ensureBook(player);
      facts.publishArchipelago(archipelago.slot);
      facts.publishPlayer(player.id);
      toLobby(player);
      player.sendMessage(say(`${mode === PlayMode.HARDCORE ? `§c${HARDCORE_MARK} Hardcore§r` : '§aSurvival§r'} it is. Building your home island…`));
      if (mode === PlayMode.HARDCORE) {
        world.sendMessage(say(`§c${HARDCORE_MARK} ${player.name}§r is starting a Hardcore run. Good luck!`));
      }
      reportSheet(player);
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
      reportSheet(player);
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
      reportSheet(player);
      forms.openWelcome(player);
    } catch (error) {
      player.sendMessage(say(`§c${error.message}`));
    }
  }

  function goHome(player) {
    try {
      const { slot } = journey.homeFor(player.id);
      sendHome(player, slot, 'Home sweet home.', { setSpawn: false });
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
    onHardcore,
    onStartOver,
    viewing,
    onViewIslands,
    log,
    onSettingsSaved: reportSheet,
  });

  // A spectator cannot use items, so the Realm Book opens on a double crouch instead (Gumdum,
  // 2026-12-06: tell them whenever they arrive as a spectator or die in Hardcore).
  const CROUCH_HINT = '§fCrouch twice quickly§7 to open your Realm Book';
  function remindCrouch(player, lead) {
    player.sendMessage(say(`§7${lead} ${CROUCH_HINT}.`));
    try {
      player.onScreenDisplay.setActionBar('§fCrouch twice§7 to open your Realm Book');
    } catch {
      // The chat line is enough.
    }
  }
  const isSpectator = player => {
    try {
      return player.getGameMode() === GameMode.Spectator;
    } catch {
      return false;
    }
  };

  // View-only after a Hardcore death: fly round the old islands as a spectator.
  function onViewIslands(player) {
    try {
      const { at } = viewing.start(player.id);
      player.setGameMode(GameMode.Spectator);
      gateway.teleport(player.id, at);
      remindCrouch(player, 'Look round your old islands.');
    } catch (error) {
      player.sendMessage(say(`§c${error?.message ?? error}`));
      forms.openWelcome(player);
    }
  }

  const arrival = {
    handle(player, { initialSpawn }) {
      const result = journey.arrive({
        playerId: player.id,
        name: player.name,
        position: player.dimension.id === 'minecraft:overworld' ? player.location : null,
      });
      const viewPoint = result.action === ArrivalAction.CHOOSE_MODE ? viewing.viewPoint(player.id) : null;
      if (viewPoint) {
        // Back while viewing their old islands: carry on.
        player.setGameMode(GameMode.Spectator);
        gateway.teleport(player.id, viewPoint);
        remindCrouch(player, 'Still looking round your old islands.');
      } else if (result.action === ArrivalAction.CHOOSE_MODE) {
        if (viewing.isViewing(player.id)) {
          // Viewing, but their old islands are gone: nothing left to view.
          viewing.end(player.id);
          player.setGameMode(GameMode.Survival);
        }
        toLobby(player);
        forms.openWelcome(player);
      } else if (result.action === ArrivalAction.WAIT_FOR_HOME) {
        toLobby(player);
        player.sendMessage(say('Your home island is still being built. Hang tight on the lobby pad.'));
      } else if (result.action === ArrivalAction.GO_HOME) {
        sendHome(player, result.slot, initialSpawn ? 'Welcome back.' : 'Back home.');
      }
      if (!viewPoint && isSpectator(player)) {
        remindCrouch(player, 'You are in spectator mode.');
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
          // They may look round their old islands before starting again.
          viewing.offer(player.id, slotBefore);
          player.sendMessage(say(`§7Your Realm Book can take you to §fView my old islands§7, flying round them as a spectator. While you look, ${CROUCH_HINT} and start a new run.`));
        }
        facts.publishPlayer(player.id);
        reportSheet(player);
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
        log.info(`islands: ${archipelago.slot} owner=${archipelago.ownerName} seed=${archipelago.seed} layout=${archipelago.layout} retired=${archipelago.retired}`);
        const pad = homeLanding.padOf(archipelago.slot);
        log.info(`islands: ${archipelago.slot} home pad=${pad.x},${pad.y},${pad.z} ${archipelago.pad ? 'placed' : 'planned'}`);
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
      } else if (id === 'skyblock:add-islands') {
        // name[|apply]: the islands newer layouts bring, for one player's live run. Without
        // apply it only says what would be added and where; apply saves it and building starts.
        const [name, mode] = message.split('|');
        try {
          const applying = mode === 'apply';
          const planned = applying ? islandUpgrade.apply(name) : islandUpgrade.plan(name);
          log.info(`add-islands: ${planned.name} slot ${planned.slot} layout ${planned.from} -> ${planned.to}, ${planned.islands.length} to add${applying ? ', saved' : ' (dry run; add |apply to save)'}`);
          for (const island of planned.islands) {
            const { x, y, z } = island.spawn;
            log.info(`add-islands: ${island.id} spawn=${Math.floor(x)},${y},${Math.floor(z)} bounds=${island.bounds.min.x},${island.bounds.min.z}..${island.bounds.max.x},${island.bounds.max.z}${island.clashes.length ? ` CLASHES with player chunks ${island.clashes.join(' ')}` : ''}`);
          }
        } catch (error) {
          log.warn(`add-islands: ${error.message ?? error}`);
        }
      } else if (id === 'skyblock:set-best-hardcore') {
        // name|days: a best Hardcore run from before the game kept one, for the website's Hall of Fame.
        const [name, days] = message.split('|');
        try {
          const set = sheets.setBestHardcore({ name, days: Number(days) });
          log.info(`set-best-hardcore: ${set.name} bestHardcoreDays=${set.bestHardcoreDays}`);
          sheets.report(set.playerId);
        } catch (error) {
          log.warn(`set-best-hardcore: ${error.message ?? error}`);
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
    personalSleep,
    sleeper,
    frogClimate,
    wildlife,
    viewing,
    ensureBook,
    goHome,
    rescueRespawn,
    landing,
    facts,
    hudSegments,
    sheets,
    sheetLive,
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
  const { worker, purger, touches, journey, milestones, gateway, registry, hudState, hudSegments, log, lobby, playTime, personalSleep, sleeper, wildlife, viewing, forms, landing } = runtime;

  // Slow ticks go to the log with what island building and clearing were doing at the worst one.
  const tickWatch = createTickWatch({
    now: () => Date.now(),
    log,
    context: () => {
      const job = worker.currentJob();
      const clearing = purger.currentJob();
      const players = world.getPlayers().length;
      return [
        `${players} player${players === 1 ? '' : 's'}`,
        job ? `building ${job.islandId}@${job.slot} ${job.phase} ${job.index}/${job.total}` : 'no island building',
        clearing ? `clearing slot ${clearing.slot} ${clearing.phase} ${clearing.index}/${clearing.total}` : null,
      ].filter(Boolean).join('; ');
    },
  });
  system.runInterval(() => tickWatch.tick(), 1);

  // Home pad landings: one at a time, each as soon as its blocks are known.
  system.runInterval(() => {
    try {
      landing.tick();
    } catch (error) {
      log.warn(`Home landing: ${error?.stack ?? error}`);
    }
  }, 1);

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

  // Sleeping for yourself: a player who rests while others are awake fades out and wakes beside the
  // bed with their night counted, night vision until sunrise, and word that it is still night.
  system.runInterval(() => {
    try {
      const online = world.getPlayers();
      const woken = personalSleep.tick(online.map(player => ({ playerId: player.id, sleeping: sleeper.isSleeping(player) })));
      for (const rest of woken) {
        const player = online.find(candidate => candidate.id === rest.playerId);
        if (!player) {
          continue;
        }
        sleeper.fade(player);
        system.runTimeout(() => {
          if (!player.isValid) {
            return;
          }
          sleeper.wake(player);
          sleeper.nightVision(player, rest.nightTicks);
        }, SLEEP_WAKE_DELAY_TICKS);
        system.runTimeout(() => {
          if (!player.isValid) {
            return;
          }
          player.sendMessage(wakeMessage(rest));
          hudSegments.accept({ playerId: player.id, source: 'sleep', text: WAKE_HUD_TEXT }, system.currentTick);
        }, SLEEP_MESSAGE_DELAY_TICKS);
        log.info(`Sleep: ${player.name} woke alone on island day ${rest.islandDay}${rest.counted ? '' : ' (night already counted)'}.`);
      }
    } catch (error) {
      log.warn(`Sleep: ${error?.stack ?? error}`);
    }
  }, SLEEP_CHECK_TICKS);

  // View-only: crouching twice quickly opens the Realm Book; flying out of the old square comes back.
  const crouches = new Map();
  system.runInterval(() => {
    const now = system.currentTick;
    for (const player of world.getPlayers()) {
      try {
        const viewer = viewing.isViewing(player.id);
        if (!viewer && player.getGameMode() !== GameMode.Spectator) {
          crouches.delete(player.id);
          continue;
        }
        const state = crouches.get(player.id) ?? { sneaking: false, lastPress: -9999 };
        if (player.isSneaking && !state.sneaking) {
          if (now - state.lastPress <= DOUBLE_CROUCH_TICKS) {
            state.lastPress = -9999;
            forms.openBook(player);
          } else {
            state.lastPress = now;
          }
        }
        state.sneaking = player.isSneaking;
        crouches.set(player.id, state);
        if (viewer && now % 20 === 0) {
          const back = viewing.returnPoint(player.id, player.location, player.dimension.id);
          if (back) {
            gateway.teleport(player.id, back);
            player.sendMessage(say('§7You can only look round your own old islands.'));
          }
        }
      } catch (error) {
        log.warn(`View-only for ${player.name}: ${error}`);
      }
    }
  }, 2);

  // Island wildlife: each island's own animals come back, a herd at a time, near players.
  system.runInterval(() => {
    if (runtime.isPaused()) {
      return;
    }
    try {
      for (const herd of wildlife.tick()) {
        log.info(`Wildlife: ${herd.count} ${herd.type.replace('minecraft:', '')} on slot ${herd.slot} ${herd.themeId} near ${herd.at.x},${herd.at.y},${herd.at.z}`);
      }
    } catch (error) {
      log.warn(`Wildlife: ${error?.stack ?? error}`);
    }
  }, WILDLIFE.everyTicks);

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
