// Composition root and pack entry point for gumdum_skyblock_expeditions: Expedition Island by
// the lobby, a gate for each structure, and private instances built for each party, in their own
// page of the Gumdum Realm Book. Gates open as players finish challenges (CHALLENGE_FACT from
// gumdum_skyblock_challenges); teams come from gumdum_skyblock_protection's TEAM_FACT.
import { world, system, BlockPermutation, BlockVolume } from '@minecraft/server';
import { ActionFormData, MessageFormData } from '@minecraft/server-ui';

import { ADDON_VERSION } from './version.js';
import { createJsonStore } from '../../../infrastructure/persistence/dynamic-properties/json-store.js';
import { createMemoryRepository } from '../../../infrastructure/persistence/dynamic-properties/companion-repositories.js';
import {
  createInstanceRepository, createIslandStateRepository, createReturnPointRepository,
} from '../../../infrastructure/persistence/dynamic-properties/expedition-repositories.js';
import { createCompanionBus } from '../../../infrastructure/bedrock/script-events/companion-bus.js';
import { createMover, presenceOf } from '../../../infrastructure/bedrock/players/teams-gateways.js';
import { EXPEDITION_MOB_TAG, countMobsNear, frameEyes, spawnMob } from '../../../infrastructure/bedrock/world/expedition-gateways.js';
import { createTickingAreaLoader } from '../../../infrastructure/chunk-loading/ticking-area-loader.js';
import { createExpeditionWriter } from '../../../infrastructure/structure-placement/expedition-writer.js';
import { createConsoleLog } from '../../../infrastructure/server/report-line.js';
import {
  CHALLENGE_FACT_ROUTE, FACTS_REQUEST_ROUTE, PLAYER_FACT_ROUTE, TEAM_FACT_ROUTE,
  isFromScript, parseChallengeFact, parsePlayerFact, parseTeamFact,
} from '../../../application/ports/skyblock-companion-contract.js';
import { createExpeditions } from '../../../application/use-cases/expeditions/expeditions.js';
import { createInstanceBuilder } from '../../../application/use-cases/expeditions/instance-builder.js';
import { findExpedition } from '../../../domain/expeditions/expedition-catalog.js';
import { isExpeditionGround, isOnIsland } from '../../../domain/expeditions/expedition-island.js';
import { isRingComplete, isRingFrame, portalSteps } from '../../../domain/expeditions/end-portal.js';
import { MOB_CHECK_TICKS, nextMob } from '../../../domain/expeditions/expedition-mobs.js';
import { createRandom } from '../../../domain/shared/value-objects/seeded-random.js';
import { createFormRunner } from '../../forms/form-runner.js';
import { createExpeditionsForms, sayExpeditions } from '../../forms/expeditions-forms.js';
import { createCompanionModule } from '../../realm-book/companion-module.js';

export const EXPEDITION_AREA_NAME = 'skyblock_expedition';
const PAD_CHECK_TICKS = 10;
const UPKEEP_TICKS = 100;
const WARNING_COOLDOWN_TICKS = 100;
const OVERWORLD = 'minecraft:overworld';
// scriptevent skyblock_expeditions:test <expedition id>   and   scriptevent skyblock_expeditions:end
const OPERATOR_ROUTES = new Set(['skyblock_expeditions:test', 'skyblock_expeditions:end']);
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
  const writer = createExpeditionWriter({ dimension: overworld, BlockVolume, BlockPermutation, structureManager: world.structureManager, log });
  const builder = createInstanceBuilder({
    areaLoader: createTickingAreaLoader({ dimension: overworld, log, name: EXPEDITION_AREA_NAME }),
    blockWriter: writer,
    ticker: { tick: () => system.currentTick },
    log,
  });
  const padOf = new Map(); // playerId -> the gate pad or exit they last stood on
  const lastPosition = new Map(); // playerId -> { position, dimensionId }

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
    returnPoints: createReturnPointRepository(store, log),
    playerFacts: createMemoryRepository(fact => fact.playerId),
    challengeFacts: createMemoryRepository(fact => fact.playerId),
    rosters: createMemoryRepository(roster => roster.ownerId),
    islandState: createIslandStateRepository(store),
    time: { now: () => Date.now() },
    builder,
  }, {
    onBuilt(instance) {
      const title = findExpedition(instance.expeditionId)?.title ?? 'expedition';
      log.info(`${title} ready for ${instance.ownerName} in square ${instance.index}.`);
      lightPortalIfReady(instance.index);
      const owner = online(instance.ownerId);
      if (!owner) {
        return;
      }
      owner.sendMessage(say(`§aYour ${title} is ready. Step on its gate to go in.`));
      try {
        owner.playSound?.('random.levelup');
      } catch {
        // A missing sound never blocks the news.
      }
      if (padOf.get(owner.id) === instance.expeditionId) {
        system.run(() => forms.openGate(owner, instance.expeditionId));
      }
    },
    onBounds(instance, bounds) {
      log.info(`Placed structure in square ${instance.index} reaches ${JSON.stringify(bounds)}.`);
    },
    onBuildFailed(instance) {
      tell(instance.ownerId, '§cYour expedition could not be built this time. Try its gate again in a few minutes.');
    },
  });

  function attempt(player, action) {
    try {
      return action() ?? true;
    } catch (error) {
      player.sendMessage(say(`§c${error.message}`));
      return null;
    }
  }

  const where = player => ({ playerId: player.id, position: player.location, dimensionId: player.dimension.id, onGround: player.isOnGround === true });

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
    end(player) {
      const ended = attempt(player, () => expeditions.end({ playerId: player.id, presence: presenceOf(world) }));
      if (ended) {
        player.sendMessage(say(`§fYour ${findExpedition(ended.expeditionId)?.title ?? 'expedition'} will be cleared away.`));
      }
    },
    start(player, gateId) {
      const instance = attempt(player, () => expeditions.start({ playerId: player.id, playerName: player.name, gateId }));
      if (instance) {
        player.sendMessage(say(`§eBuilding your ${findExpedition(gateId).title}. You will be told when it is ready.`));
      }
    },
    enter(player, index) {
      const entry = attempt(player, () => expeditions.enter({ playerId: player.id, index, onGround: player.isOnGround === true }));
      if (entry && mover.move(player, entry.arrival, { dimension: overworld })) {
        padOf.set(player.id, 'arrived');
        player.sendMessage(say(`§aWelcome to the ${findExpedition(entry.instance.expeditionId).title}. §7Stand on the lodestone pads to leave.`));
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
    ui: { ActionFormData, MessageFormData },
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
      lastPosition.set(player.id, { position: { ...player.location }, dimensionId });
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
        forms.openExit(player);
      } else if (pad) {
        forms.openGate(player, pad);
      }
    }
  }, PAD_CHECK_TICKS);

  // ---- building, clearing, and upkeep ----------------------------------------------------------
  system.runInterval(() => {
    try {
      builder.tick();
    } catch (error) {
      log.warn(`Expedition builder: ${error}`);
    }
  }, 1);

  system.runInterval(() => {
    for (const cleared of expeditions.upkeep(presenceOf(world))) {
      log.info(`Clearing ${cleared.expeditionId} in square ${cleared.index}; nobody has used it for a while.`);
    }
  }, UPKEEP_TICKS);

  const random = createRandom(Date.now() >>> 0);
  system.runInterval(() => {
    for (const target of expeditions.mobTargets(presenceOf(world))) {
      const centre = target.anchors.reduce((sum, at) => ({ x: sum.x + at.x / target.anchors.length, y: sum.y + at.y / target.anchors.length, z: sum.z + at.z / target.anchors.length }), { x: 0, y: 0, z: 0 });
      const mob = nextMob(target.rule, target.anchors, countMobsNear(overworld, centre, target.rule.radius, target.rule.types), random);
      if (mob) {
        spawnMob(overworld, mob.type, mob.at, log);
      }
    }
  }, MOB_CHECK_TICKS);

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
  world.beforeEvents.playerBreakBlock.subscribe(event => guard(event, event.player, event.block));
  world.beforeEvents.playerInteractWithBlock.subscribe(event => {
    if (event.itemStack) {
      guard(event, event.player, event.block);
    }
  });

  // ---- coming and going ------------------------------------------------------------------------
  world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
    if (!initialSpawn) {
      return;
    }
    const spot = expeditions.playerRejoined({ playerId: player.id, position: player.location, dimensionId: player.dimension.id });
    if (spot) {
      system.runTimeout(() => {
        if (player.isValid && mover.move(player, spot, { dimension: overworld })) {
          player.sendMessage(say('§7Your expedition was cleared while you were away, so you are back at its gate.'));
        }
      }, 20);
    }
  });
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
    if (deadEntity?.typeId === 'minecraft:player') {
      expeditions.playerDied(deadEntity.id);
    }
  });
  world.afterEvents.playerLeave.subscribe(({ playerId }) => {
    const last = lastPosition.get(playerId);
    if (last) {
      expeditions.playerLeft({ playerId, ...last });
    }
    lastPosition.delete(playerId);
    padOf.delete(playerId);
    lastWarning.delete(playerId);
  });

  // ---- operator tests from the server console --------------------------------------------------
  function operatorCommand(id, message) {
    try {
      if (id === 'skyblock_expeditions:test') {
        const instance = expeditions.startForOperator(message);
        log.info(`Operator test: building ${message} in square ${instance.index}.`);
      } else {
        const ended = expeditions.endForOperator();
        log.info(`Operator test: clearing ${ended.expeditionId} in square ${ended.index}.`);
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
      [PLAYER_FACT_ROUTE]: [parsePlayerFact, fact => expeditions.recordPlayer(fact)],
      [CHALLENGE_FACT_ROUTE]: [parseChallengeFact, fact => expeditions.recordChallenge(fact)],
      [TEAM_FACT_ROUTE]: [parseTeamFact, fact => expeditions.recordTeam(fact)],
    };
    if (OPERATOR_ROUTES.has(event.id)) {
      if (isFromScript(event)) {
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
  expeditions.resume();
  bus.publish(FACTS_REQUEST_ROUTE, 'refresh');
}
