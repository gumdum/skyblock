// Composition root and pack entry point for gumdum_skyblock_expeditions: Expedition Island by
// the lobby, a gate for each structure, and a permanent copy of each for every team, in their own
// page of the Gumdum Realm Book. Gates open as players finish challenges (CHALLENGE_FACT from
// gumdum_skyblock_challenges); teams come from gumdum_skyblock_protection's TEAM_FACT.
import { world, system, BlockPermutation, BlockVolume, ItemStack } from '@minecraft/server';
import { ActionFormData, ModalFormData, MessageFormData } from '@minecraft/server-ui';

import { ADDON_VERSION } from './version.js';
import { createJsonStore } from '../../../infrastructure/persistence/dynamic-properties/json-store.js';
import { createMemoryRepository } from '../../../infrastructure/persistence/dynamic-properties/companion-repositories.js';
import {
  createExplorerRepository, createInstanceRepository, createIslandStateRepository, createPlacedRepository, createReturnPointRepository,
} from '../../../infrastructure/persistence/dynamic-properties/expedition-repositories.js';
import { createCompanionBus } from '../../../infrastructure/bedrock/script-events/companion-bus.js';
import { createMover, presenceOf } from '../../../infrastructure/bedrock/players/teams-gateways.js';
import {
  EXPEDITION_MOB_TAG, clearNetherPortals, countMobsNear, frameEyes, lightAt, sendVillager, spawnMob, villagersIn,
} from '../../../infrastructure/bedrock/world/expedition-gateways.js';
import { createCarried } from '../../../infrastructure/bedrock/players/generator-gateways.js';
import { createExperience } from '../../../infrastructure/bedrock/players/challenge-gateways.js';
import { createTickingAreaLoader } from '../../../infrastructure/chunk-loading/ticking-area-loader.js';
import { createExpeditionWriter } from '../../../infrastructure/structure-placement/expedition-writer.js';
import { createConsoleLog } from '../../../infrastructure/server/report-line.js';
import {
  CHALLENGE_FACT_ROUTE, FACTS_REQUEST_ROUTE, PLAYER_FACT_ROUTE, TEAM_FACT_ROUTE,
  isFromScript, parseChallengeFact, parsePlayerFact, parseTeamFact,
} from '../../../application/ports/skyblock-companion-contract.js';
import { createExpeditions } from '../../../application/use-cases/expeditions/expeditions.js';
import { createInstanceBuilder } from '../../../application/use-cases/expeditions/instance-builder.js';
import { createVillagerTrips } from '../../../application/use-cases/expeditions/villager-trips.js';
import { createExpeditionFacts } from '../../../application/use-cases/expeditions/expedition-facts.js';
import { UNINVITED_VISITORS, findExpedition } from '../../../domain/expeditions/expedition-catalog.js';
import { isExpeditionGround, isOnIsland } from '../../../domain/expeditions/expedition-island.js';
import { isRingComplete, isRingFrame, portalSteps } from '../../../domain/expeditions/end-portal.js';
import { MOB_CHECK_TICKS, nextMob, openSpots } from '../../../domain/expeditions/expedition-mobs.js';
import { instanceIndexAt } from '../../../domain/expeditions/instance-pool.js';
import { isIgnitionItem } from '../../../domain/expeditions/expedition-trips.js';
import { TREASURE_MAP_ITEM, bearingTo } from '../../../domain/expeditions/treasure-map.js';
import { createRandom } from '../../../domain/shared/value-objects/seeded-random.js';
import { createFormRunner } from '../../forms/form-runner.js';
import { createExpeditionsForms, sayExpeditions } from '../../forms/expeditions-forms.js';
import { createCompanionModule } from '../../realm-book/companion-module.js';

export const EXPEDITION_AREA_NAME = 'skyblock_expedition';
const PAD_CHECK_TICKS = 10;
// How often everyone is checked for standing in a copy they did not come into by its gate.
const STRAY_CHECK_TICKS = 20;
const VISITOR_REACH = 96; // blocks round a player in an expedition swept for wandering traders
// The landing spot for villagers going home is loaded with its own ticking area first; this long
// at most, then the trip is called off with nothing paid.
const VILLAGER_LOAD_TICKS = 200;
const VILLAGER_AREA_NAME = 'skyblock_villagers';
const UPKEEP_TICKS = 100;
const WARNING_COOLDOWN_TICKS = 100;
const OVERWORLD = 'minecraft:overworld';
// The lobby's chunks (the main add-on's lobby area, -16..15 on x and z) and how long the builder
// waits for them after a start before building anyway (5 minutes).
const SPAWN_CHUNK_PROBES = Object.freeze([[-16, -16], [-16, 0], [0, -16], [0, 0]].map(([x, z]) => Object.freeze({ x, y: 63, z })));
const SPAWN_WAIT_TICKS = 6000;
function spawnChunksLoaded(dimension) {
  try {
    return SPAWN_CHUNK_PROBES.every(point => dimension.isChunkLoaded(point));
  } catch {
    return false;
  }
}
// scriptevent skyblock_expeditions:test <expedition id>   and   scriptevent skyblock_expeditions:end
// scriptevent skyblock_expeditions:clear <owner name>|<expedition id>   (server console only: clears
// a player's copy and frees everyone bound to it, so their next trip builds a fresh one)
const CLEAR_ROUTE = 'skyblock_expeditions:clear';
const OPERATOR_ROUTES = new Set(['skyblock_expeditions:test', 'skyblock_expeditions:end', CLEAR_ROUTE]);
const log = createConsoleLog({ prefix: '[Gumdum Skyblock Expeditions]' });

world.afterEvents.worldLoad.subscribe(() => {
  try {
    start();
    log.info(`Gumdum Skyblock Expeditions ${ADDON_VERSION} ready.`);
  } catch (error) {
    log.warn(`Startup failed: ${error?.stack ?? error}`);
  }
});

function start() {
  const store = createJsonStore({ world, log });
  const overworld = world.getDimension(OVERWORLD);
  const bus = createCompanionBus({ system, log });
  const mover = createMover({ world, log });
  const say = sayExpeditions;
  const online = playerId => world.getPlayers().find(player => player.id === playerId && player.isValid) ?? null;
  const tell = (playerId, text) => online(playerId)?.sendMessage(say(text));
  const writer = createExpeditionWriter({ dimension: overworld, BlockVolume, BlockPermutation, ItemStack, structureManager: world.structureManager, log });
  const builder = createInstanceBuilder({
    areaLoader: createTickingAreaLoader({ dimension: overworld, log, name: EXPEDITION_AREA_NAME }),
    blockWriter: writer,
    ticker: { tick: () => system.currentTick },
    log,
  });
  const padOf = new Map(); // playerId -> the gate pad or exit they last stood on

  function lightPortalIfReady(index) {
    const ring = expeditions.portalOf(index);
    if (ring && isRingComplete(frameEyes(overworld, ring.frames))) {
      for (const step of portalSteps(ring)) {
        writer.apply(step);
      }
      return true;
    }
    return false;
  }

  const expeditions = createExpeditions({
    instances: createInstanceRepository(store, log),
    explorers: createExplorerRepository(store, log),
    returnPoints: createReturnPointRepository(store, log),
    playerFacts: createMemoryRepository(fact => fact.playerId),
    challengeFacts: createMemoryRepository(fact => fact.playerId),
    rosters: createMemoryRepository(roster => roster.ownerId),
    islandState: createIslandStateRepository(store),
    time: { now: () => Date.now() },
    builder,
    placed: createPlacedRepository(store, log),
  }, {
    onBuilt(instance) {
      const title = findExpedition(instance.expeditionId)?.title ?? 'expedition';
      log.info(`${title} ready for ${instance.ownerName}'s team in square ${instance.index}.`);
      lightPortalIfReady(instance.index);
      const starter = online(instance.startedBy);
      if (!starter) {
        return;
      }
      const whose = instance.ownerId === starter.id ? 'Your' : `${instance.ownerName || 'Your team'}'s`;
      starter.sendMessage(say(`§a${whose} ${title} is ready. Step on its gate to go in.`));
      try {
        starter.playSound?.('random.levelup');
      } catch {
        // A missing sound never blocks the news.
      }
      if (padOf.get(starter.id) === instance.expeditionId) {
        system.run(() => forms.openGate(starter, instance.expeditionId));
      }
    },
    onBounds(instance, bounds) {
      log.info(`Placed structure in square ${instance.index} reaches ${JSON.stringify(bounds)}.`);
    },
    onBuildFailed(instance) {
      tell(instance.startedBy, '§cThat expedition could not be built this time. Try its gate again in a few minutes.');
    },
  });
  const expeditionFacts = createExpeditionFacts({ companionBus: bus }, { treasureAt: expeditions.treasureAt });

  function attempt(player, action) {
    try {
      return action() ?? true;
    } catch (error) {
      player.sendMessage(say(`§c${error.message}`));
      return null;
    }
  }

  const where = player => ({ playerId: player.id, position: player.location, dimensionId: player.dimension.id, onGround: player.isOnGround === true });

  // ---- villagers home from the Village's exit pad ------------------------------------------------
  const trips = createVillagerTrips({ carried: createCarried({ world, ItemStack, log }), experience: createExperience({ world }) });
  const villagerLoader = createTickingAreaLoader({ dimension: overworld, log, name: VILLAGER_AREA_NAME });
  let villagerTrip = null; // one at a time: the landing spot's ticking area is shared
  const villagersOnPadOf = player => {
    const box = expeditions.villagerPadAt(player.location, player.dimension.id);
    return box ? villagersIn(overworld, box) : null;
  };
  // What the exit pad menu shows about villagers, or null outside the Village.
  function villagerView(player) {
    const villagers = villagersOnPadOf(player);
    return villagers ? trips.quote({ playerId: player.id, count: villagers.length }) : null;
  }
  function spawnOf(player) {
    try {
      const spawn = player.getSpawnPoint?.();
      return spawn ? { location: { x: spawn.x, y: spawn.y, z: spawn.z }, dimensionId: spawn.dimension?.id } : null;
    } catch {
      return null;
    }
  }
  function sendVillagersHome(player) {
    if (villagerTrip) {
      player.sendMessage(say('§7Another villager trip is on its way. Try again in a few seconds.'));
      return;
    }
    const count = villagersOnPadOf(player)?.length ?? 0;
    const landing = attempt(player, () => trips.check({ playerId: player.id, count, spawn: spawnOf(player) }));
    if (!landing) {
      return;
    }
    const area = { min: { x: Math.floor(landing.x) - 1, y: Math.floor(landing.y), z: Math.floor(landing.z) - 1 }, max: { x: Math.floor(landing.x) + 1, y: Math.floor(landing.y), z: Math.floor(landing.z) + 1 } };
    villagerLoader.request(area);
    player.sendMessage(say('§7Getting your spawn point ready for the villagers...'));
    const started = system.currentTick;
    villagerTrip = system.runInterval(() => {
      const done = () => {
        system.clearRun(villagerTrip);
        villagerTrip = null;
        system.runTimeout(() => villagerLoader.release(), 100);
      };
      if (!player.isValid) {
        done();
        return;
      }
      if (!villagerLoader.isReady(area)) {
        if (system.currentTick - started > VILLAGER_LOAD_TICKS) {
          player.sendMessage(say('§cYour spawn point would not load, so the villagers stayed. Nothing was paid.'));
          done();
        }
        return;
      }
      done();
      // Everything again, in this one tick: who is on the pad now, the spot, and the price.
      const villagers = villagersOnPadOf(player) ?? [];
      const spot = attempt(player, () => trips.check({ playerId: player.id, count: villagers.length, spawn: spawnOf(player) }));
      if (!spot) {
        return;
      }
      const moved = villagers.filter(villager => sendVillager(villager, spot, overworld, log)).length;
      attempt(player, () => trips.charge({ playerId: player.id, count: moved }));
      if (moved) {
        expeditionFacts.villagersHome(player.id);
        player.sendMessage(say(`§a${moved === 1 ? 'Your villager is' : `Your ${moved} villagers are`} at your spawn point. §7Paid ${trips.quote({ playerId: player.id, count: moved }).text}.`));
        log.info(`${player.name} took ${moved} villager${moved === 1 ? '' : 's'} home.`);
      }
      if (moved < villagers.length) {
        player.sendMessage(say('§cA villager could not be moved, and was not paid for.'));
      }
    }, 5);
  }

  const controls = {
    travel(player) {
      const arrival = attempt(player, () => expeditions.travel(where(player)));
      if (arrival && mover.move(player, arrival, { dimension: overworld })) {
        player.sendMessage(say('§fWelcome to Expedition Island. Stand on a gate to see where it leads. §7Return from the Realm Book.'));
      }
    },
    returnBack(player) {
      const back = attempt(player, () => expeditions.returnBack(where(player)));
      if (back) {
        mover.move(player, back.location, { dimension: world.getDimension(back.dimensionId) });
      }
    },
    leave(player) {
      const spot = attempt(player, () => expeditions.leave(where(player)));
      if (spot && mover.move(player, spot, { dimension: overworld })) {
        padOf.set(player.id, 'returning');
        player.sendMessage(say('§fBack on Expedition Island.'));
      }
    },
    start(player, gateId, ownerId) {
      const instance = attempt(player, () => expeditions.start({ playerId: player.id, playerName: player.name, gateId, ownerId }));
      if (instance) {
        const whose = instance.ownerId === player.id ? 'your' : `${instance.ownerName || 'your team'}'s`;
        player.sendMessage(say(`§eBuilding ${whose} ${findExpedition(gateId).title}. You will be told when it is ready.`));
      }
    },
    sendVillagersHome,
    enter(player, index, { skipWarning = false } = {}) {
      const entry = attempt(player, () => expeditions.enter({ playerId: player.id, index, onGround: player.isOnGround === true, skipWarning }));
      if (entry && mover.move(player, entry.arrival, { dimension: overworld })) {
        padOf.set(player.id, 'arrived');
        expeditionFacts.entered(player.id, entry.instance.expeditionId);
        player.sendMessage(say(`§aWelcome to the ${findExpedition(entry.instance.expeditionId).title}. §7Stand on the lodestone pads to leave.`));
        if (entry.bound) {
          log.info(`${player.name} is now bound to ${entry.instance.ownerName}'s ${entry.instance.expeditionId} in square ${entry.instance.index}.`);
        }
      }
    },
  };

  const module = createCompanionModule({
    system,
    log,
    descriptor: {
      id: 'skyblock_expeditions',
      module_id: 'gumdum:skyblock_expeditions',
      addon_id: 'gumdum.skyblock_expeditions',
      title: 'Expeditions',
      buttonLabel: 'Expeditions',
      version: ADDON_VERSION,
      availability: 'loaded',
      summary: 'Dungeons, trial chambers, the stronghold',
      icon: 'textures/items/ender_eye',
      route: { scriptEventId: 'gumdum_skyblock:expeditions_open', message: 'open' },
    },
  });
  const forms = createExpeditionsForms({
    ui: { ActionFormData, ModalFormData, MessageFormData },
    forms: createFormRunner({ system, log }),
    system,
    expeditions,
    controls,
    module,
  });

  // ---- gates and exits: a menu when you step onto a pad, once per visit to it --------------------
  system.runInterval(() => {
    for (const player of world.getPlayers()) {
      if (!player.isValid) {
        continue;
      }
      const dimensionId = player.dimension.id;
      let pad = null;
      if (isOnIsland(player.location, dimensionId)) {
        pad = expeditions.gateAt(player.location, dimensionId);
      } else if (expeditions.isOnExit(player.location, dimensionId)) {
        pad = 'exit';
      }
      const previous = padOf.get(player.id) ?? null;
      if (pad === previous || (!pad && (previous === 'returning' || previous === 'arrived'))) {
        if (!pad) {
          padOf.delete(player.id);
        }
        continue;
      }
      padOf.set(player.id, pad);
      if (pad === 'exit') {
        forms.openExit(player, villagerView(player));
      } else if (pad) {
        forms.openGate(player, pad);
      }
    }
  }, PAD_CHECK_TICKS);

  // ---- building, clearing, and upkeep ----------------------------------------------------------
  // After a start the builder waits for the lobby round spawn to load. On BDS 1.26.70 the lobby's
  // area and this add-on's work area (Expedition Island overlaps it) never finished loading while
  // both were asked for; each loaded within a second once the other let go (throwaway server,
  // 2026-12-08). Gives up waiting after SPAWN_WAIT_TICKS.
  let spawnLoaded = false;
  let waitedTicks = 0;
  system.runInterval(() => {
    if (!spawnLoaded) {
      waitedTicks += 1;
      spawnLoaded = waitedTicks >= SPAWN_WAIT_TICKS || spawnChunksLoaded(overworld);
      if (!spawnLoaded) {
        return;
      }
      log.info(`Building starts ${(waitedTicks / 20).toFixed(1)} seconds after start, the lobby loaded.`);
    }
    try {
      builder.tick();
    } catch (error) {
      log.warn(`Expedition builder: ${error}`);
    }
  }, 1);

  system.runInterval(() => {
    for (const cleared of expeditions.upkeep(presenceOf(world))) {
      log.info(`Clearing the operator's ${cleared.expeditionId} in square ${cleared.index}; nobody has used it for a while.`);
    }
  }, UPKEEP_TICKS);

  const random = createRandom(Date.now() >>> 0);
  system.runInterval(() => {
    for (const target of expeditions.mobTargets(presenceOf(world))) {
      const centre = target.anchors.reduce((sum, at) => ({ x: sum.x + at.x / target.anchors.length, y: sum.y + at.y / target.anchors.length, z: sum.z + at.z / target.anchors.length }), { x: 0, y: 0, z: 0 });
      const spots = openSpots(target.rule, target.anchors, { players: target.players, lightAt: spot => lightAt(overworld, spot) });
      const mob = nextMob(target.rule, spots, countMobsNear(overworld, centre, target.rule.radius, target.rule.types), random);
      if (mob) {
        spawnMob(overworld, mob.type, mob.at, log);
      }
    }
  }, MOB_CHECK_TICKS);

  // ---- the shipwreck's buried treasure, opened ---------------------------------------------------
  world.afterEvents.playerInteractWithBlock.subscribe(({ block, player }) => {
    if (block?.typeId === 'minecraft:chest' && player && block.dimension?.id === OVERWORLD) {
      expeditionFacts.openedChest({ playerId: player.id, position: block.location, dimensionId: OVERWORLD });
    }
  });

  // ---- the stronghold's End portal -------------------------------------------------------------
  world.afterEvents.playerInteractWithBlock.subscribe(({ block }) => {
    if (block?.typeId !== 'minecraft:end_portal_frame' || block.dimension?.id !== OVERWORLD) {
      return;
    }
    const instance = expeditions.instanceAt(block.location, OVERWORLD);
    const ring = instance ? expeditions.portalOf(instance.index) : null;
    if (ring && isRingFrame(ring, block.location)) {
      system.run(() => {
        if (lightPortalIfReady(instance.index)) {
          for (const player of world.getPlayers()) {
            if (expeditions.instanceAt(player.location, player.dimension.id)?.index === instance.index) {
              player.sendMessage(say('§5The End portal opens.'));
            }
          }
        }
      });
    }
  });

  // ---- Expedition Island and the exit arches are not for building on ---------------------------
  const lastWarning = new Map();
  function guard(event, player, block) {
    if (!block?.location) {
      return;
    }
    const dimensionId = block.dimension?.id;
    const island = isExpeditionGround(block.location, dimensionId);
    if (!island && !expeditions.isExitArch(block.location, dimensionId)) {
      return;
    }
    event.cancel = true;
    const now = system.currentTick;
    if (now - (lastWarning.get(player.id) ?? -WARNING_COOLDOWN_TICKS) >= WARNING_COOLDOWN_TICKS) {
      lastWarning.set(player.id, now);
      const text = island ? '§7Expedition Island is not for building on.' : '§7The way out stays as it is.';
      system.run(() => player.sendMessage(say(text)));
    }
  }
  world.beforeEvents.playerBreakBlock.subscribe(event => {
    const { player, block } = event;
    if (block?.location && expeditions.isLockedBlock(block.location, block.dimension?.id, block.typeId)) {
      // An expedition's ground stays: grass, dirt, sand, and the village's farmland. No dirt mine.
      event.cancel = true;
      const now = system.currentTick;
      if (now - (lastWarning.get(player.id) ?? -WARNING_COOLDOWN_TICKS) >= WARNING_COOLDOWN_TICKS) {
        lastWarning.set(player.id, now);
        const tilled = block.typeId === 'minecraft:farmland' || block.typeId === 'minecraft:dirt';
        const text = tilled ? '§7An expedition\'s ground stays. Till trampled dirt with a hoe.' : '§7An expedition\'s ground stays where it is.';
        system.run(() => player.sendMessage(say(text)));
      }
      return;
    }
    guard(event, player, block);
  });
  // A block a player places in a copy stays theirs to break, even dirt or sand (placed-blocks.js).
  world.afterEvents.playerPlaceBlock.subscribe(({ block }) => {
    try {
      if (block?.location && instanceIndexAt(block.location, block.dimension?.id) !== null) {
        expeditions.notePlaced(block.location, block.dimension.id, block.typeId);
      }
    } catch (error) {
      log.warn(`Could not note a placed block: ${error}`);
    }
  });
  world.afterEvents.playerBreakBlock.subscribe(({ block }) => {
    try {
      if (block?.location && instanceIndexAt(block.location, block.dimension?.id) !== null) {
        expeditions.noteRemoved(block.location, block.dimension.id);
      }
    } catch (error) {
      log.warn(`Could not forget a broken block: ${error}`);
    }
  });
  // Explosions spare an expedition's ground, its exit arches, and Expedition Island, so TNT is no
  // way round the lock.
  world.beforeEvents.explosion?.subscribe(event => {
    try {
      const dimensionId = event.dimension?.id;
      if (dimensionId !== OVERWORLD) {
        return;
      }
      const blocks = event.getImpactedBlocks();
      const spared = block => {
        const { location, typeId } = block;
        if (isExpeditionGround(location, dimensionId)) {
          return true;
        }
        return instanceIndexAt(location, dimensionId) !== null
          && (expeditions.isLockedBlock(location, dimensionId, typeId) || expeditions.isExitArch(location, dimensionId));
      };
      const kept = blocks.filter(block => !spared(block));
      if (kept.length !== blocks.length) {
        event.setImpactedBlocks(kept);
      }
    } catch (error) {
      log.warn(`Could not check an explosion: ${error}`);
    }
  });
  world.beforeEvents.playerInteractWithBlock.subscribe(event => {
    if (!event.itemStack) {
      return;
    }
    const block = event.block;
    if (isIgnitionItem(event.itemStack.typeId) && block?.location && instanceIndexAt(block.location, block.dimension?.id) !== null) {
      // No fire, so no Nether portal: an expedition is entered by its gate and left by its exit.
      event.cancel = true;
      const player = event.player;
      const now = system.currentTick;
      if (now - (lastWarning.get(player.id) ?? -WARNING_COOLDOWN_TICKS) >= WARNING_COOLDOWN_TICKS) {
        lastWarning.set(player.id, now);
        system.run(() => player.sendMessage(say('§7Fire cannot be lit in an expedition.')));
      }
      return;
    }
    guard(event, event.player, block);
  });

  // ---- the shipwreck's treasure map ------------------------------------------------------------
  world.afterEvents.itemUse.subscribe(({ itemStack, source }) => {
    if (itemStack?.typeId !== TREASURE_MAP_ITEM || source?.typeId !== 'minecraft:player') {
      return;
    }
    const spot = expeditions.treasureAt(source.location, source.dimension.id);
    let text;
    if (!spot) {
      text = '§7The map shows a reef with an X on it. It means nothing here: use it at the shipwreck.';
    } else {
      const bearing = bearingTo(source.location, spot);
      const parts = [['north', bearing.north], ['south', bearing.south], ['east', bearing.east], ['west', bearing.west]]
        .filter(([, blocks]) => blocks > 0)
        .map(([way, blocks]) => `${blocks} ${blocks === 1 ? 'block' : 'blocks'} ${way}`);
      text = bearing.here ? '§eX marks the spot: you are standing on it. Dig!' : `§eX marks the spot: ${parts.join(' and ')} of you.`;
    }
    try {
      source.onScreenDisplay.setActionBar(text);
    } catch {
      source.sendMessage(say(text));
    }
  });

  // ---- Nether portals: none in an expedition -----------------------------------------------------
  // A portal could still appear (Bedrock makes one where a player comes out of the Nether, or lava
  // lights a fire): whoever goes through it takes it out, and the stray check below moves anyone
  // who came in that way back to the gate.
  world.afterEvents.playerDimensionChange?.subscribe(({ fromDimension, fromLocation, toDimension, toLocation }) => {
    const ends = [[fromDimension, fromLocation, 0], [toDimension, toLocation, 5]];
    for (const [dimension, location, delay] of ends) {
      if (dimension?.id === OVERWORLD && location && instanceIndexAt(location, OVERWORLD) !== null) {
        system.runTimeout(() => {
          const cleared = clearNetherPortals(overworld, BlockVolume, location, log);
          if (cleared > 0) {
            log.info(`Took out a Nether portal in expedition square ${instanceIndexAt(location, OVERWORLD)}.`);
          }
        }, delay);
      }
    }
  });

  // ---- coming and going ------------------------------------------------------------------------
  // Anyone in a copy that is not theirs (in by a portal, an elytra, or an ender pearl; or logged
  // back in after leaving its team) goes back to its gate.
  function moveStrays(presence, message = '§7Expeditions are entered by their gates, and that one is not open to you, so you are back at its gate.') {
    for (const { playerId, spot } of expeditions.strays(presence)) {
      const player = world.getPlayers().find(entry => entry.id === playerId && entry.isValid);
      if (player && mover.move(player, spot, { dimension: overworld })) {
        player.sendMessage(say(message));
      }
    }
  }
  system.runInterval(() => {
    const presence = presenceOf(world);
    if (!presence.some(entry => instanceIndexAt(entry.position, entry.dimensionId) !== null)) {
      return;
    }
    moveStrays(presence);
    turnAwayVisitors(presence);
  }, STRAY_CHECK_TICKS);

  // A player who started over loses every copy they own: whoever is in one goes back to its gate
  // at once, before the clearing reaches them.
  function recordPlayer(fact) {
    const { startedOver, retired } = expeditions.recordPlayer(fact);
    if (!startedOver) {
      return;
    }
    log.info(`${fact.name || fact.playerId} started over: their expedition bindings are released.`);
    for (const instance of retired) {
      log.info(`Clearing ${instance.ownerName}'s ${instance.expeditionId} in square ${instance.index}; its owner started over.`);
    }
    if (retired.length) {
      system.run(() => moveStrays(presenceOf(world), '§7The owner of that expedition started over, so it is gone, and you are back at its gate.'));
    }
  }
  // Wandering traders and their llamas that are in an expedition anyway (walked in, or there since
  // before a restart) go too: the spawn check below only sees them arrive.
  function turnAwayVisitors(presence) {
    for (const entry of presence) {
      if (entry.dimensionId !== OVERWORLD || instanceIndexAt(entry.position, OVERWORLD) === null) {
        continue;
      }
      for (const type of UNINVITED_VISITORS) {
        for (const entity of overworld.getEntities({ type, location: entry.position, maxDistance: VISITOR_REACH })) {
          try {
            const wild = expeditions.removesMob({
              isMob: true, isMonster: false, typeId: entity.typeId, ours: entity.hasTag(EXPEDITION_MOB_TAG),
              cause: 'Present', position: entity.location, dimensionId: OVERWORLD,
            });
            if (wild) {
              entity.remove();
            }
          } catch {
            // Already gone.
          }
        }
      }
    }
  }
  // No wild mobs in an expedition: anything that spawns there and does not belong is removed at once.
  world.afterEvents.entitySpawn.subscribe(({ entity, cause }) => {
    try {
      if (!entity?.isValid || entity.typeId === 'minecraft:player') {
        return;
      }
      const dimensionId = entity.dimension.id;
      if (!expeditions.instanceAt(entity.location, dimensionId)) {
        return;
      }
      const family = entity.getComponent('minecraft:type_family');
      const has = name => family?.hasTypeFamily(name) === true;
      const wild = expeditions.removesMob({
        isMob: has('mob') && !has('inanimate'), // armour stands are "mob" too
        isMonster: has('monster'),
        typeId: entity.typeId,
        ours: entity.hasTag(EXPEDITION_MOB_TAG),
        cause,
        position: entity.location,
        dimensionId,
      });
      if (wild) {
        entity.remove();
      }
    } catch {
      // An entity that is already gone needs nothing done.
    }
  });
  world.afterEvents.entityDie.subscribe(({ deadEntity }) => {
    if (deadEntity?.typeId !== 'minecraft:player') {
      return;
    }
    const { released, retired } = expeditions.playerDied(deadEntity.id);
    if (released) {
      log.info(`${deadEntity.name ?? deadEntity.id} died in Hardcore: their expedition bindings are released.`);
    }
    for (const instance of retired) {
      log.info(`Clearing ${instance.ownerName}'s old ${instance.expeditionId} in square ${instance.index}; its owner started over, or nobody is bound to it any more.`);
    }
    if (retired.length) {
      system.run(() => moveStrays(presenceOf(world), '§7The owner of that expedition started over, so it is gone, and you are back at its gate.'));
    }
  });
  world.afterEvents.playerLeave.subscribe(({ playerId }) => {
    padOf.delete(playerId);
    lastWarning.delete(playerId);
  });

  // ---- operator tests from the server console --------------------------------------------------
  function operatorCommand(id, message) {
    try {
      if (id === 'skyblock_expeditions:test') {
        const instance = expeditions.startForOperator(message);
        log.info(`Operator test: building ${message} in square ${instance.index}.`);
      } else if (id === CLEAR_ROUTE) {
        const [ownerName, expeditionId] = message.split('|').map(part => part.trim());
        const { instance, released } = expeditions.clearCopyForOperator({ ownerName, expeditionId, presence: presenceOf(world) });
        log.info(`Operator: clearing ${instance.ownerName}'s ${instance.expeditionId} in square ${instance.index}; ${released.length} binding(s) released.`);
      } else {
        for (const ended of expeditions.endForOperator()) {
          log.info(`Operator test: clearing ${ended.expeditionId} in square ${ended.index}.`);
        }
      }
    } catch (error) {
      log.warn(`Operator test: ${error.message}`);
    }
  }

  // ---- Realm Book and facts --------------------------------------------------------------------
  system.afterEvents.scriptEventReceive.subscribe(event => {
    if (module.isDiscovery(event)) {
      module.announce();
      return;
    }
    const routes = {
      [PLAYER_FACT_ROUTE]: [parsePlayerFact, recordPlayer],
      [CHALLENGE_FACT_ROUTE]: [parseChallengeFact, fact => expeditions.recordChallenge(fact)],
      [TEAM_FACT_ROUTE]: [parseTeamFact, fact => expeditions.recordTeam(fact)],
    };
    if (OPERATOR_ROUTES.has(event.id)) {
      if (event.id === CLEAR_ROUTE ? event.sourceType === 'Server' : isFromScript(event)) {
        system.run(() => operatorCommand(event.id, String(event.message ?? '').trim()));
      }
      return;
    }
    const route = routes[event.id];
    if (route) {
      const fact = isFromScript(event) ? route[0](event.message) : null;
      if (fact) {
        try {
          route[1](fact);
        } catch (error) {
          log.warn(`Could not record ${event.id}: ${error}`);
        }
      }
      return;
    }
    const player = module.openRequestFrom(event);
    if (player) {
      system.run(() => forms.open(player));
    }
  });
  module.start();
  for (const { instance, reason } of expeditions.resume()) {
    log.info(reason === 'design'
      ? `Clearing ${instance.ownerName}'s ${instance.expeditionId} in square ${instance.index}: built from an older design; its team's next trip builds the new one.`
      : `Clearing ${instance.ownerName}'s ${instance.expeditionId} in square ${instance.index}: built before bedrock ground, and nobody is bound to it.`);
  }
  bus.publish(FACTS_REQUEST_ROUTE, 'refresh');
}
