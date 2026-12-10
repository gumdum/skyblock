// Composition root and pack entry point for gumdum_skyblock_teams: Visit Islands and warps, open
// or closed islands, visitors (kick and ban), and team chat. Islands (and the home pads warps land
// on) come from gumdum_skyblock_main's facts and teams from gumdum_skyblock_protection's TEAM_FACTs.
import { world, system, CommandPermissionLevel, CustomCommandParamType, CustomCommandStatus } from '@minecraft/server';
import { ActionFormData, ModalFormData, MessageFormData } from '@minecraft/server-ui';

import { ADDON_VERSION } from './version.js';
import { createJsonStore } from '../../../infrastructure/persistence/dynamic-properties/json-store.js';
import { createMemoryRepository } from '../../../infrastructure/persistence/dynamic-properties/companion-repositories.js';
import { createChatChoiceRepository, createIslandSettingsRepository } from '../../../infrastructure/persistence/dynamic-properties/teams-repositories.js';
import { createCompanionBus } from '../../../infrastructure/bedrock/script-events/companion-bus.js';
import { createMover, groundAt, presenceOf } from '../../../infrastructure/bedrock/players/teams-gateways.js';
import { createConsoleLog } from '../../../infrastructure/server/report-line.js';
import { createTickingAreaLoader } from '../../../infrastructure/chunk-loading/ticking-area-loader.js';
import { createBlockReader } from '../../../infrastructure/bedrock/world/block-reader.js';
import { parseArchipelagoHome } from '../../../application/ports/home-pad-fact.js';
import { LandingResult, createLandingQueue } from '../../../application/services/landing-queue.js';
import { standOn } from '../../../domain/islands/home-pad.js';
import {
  ARCHIPELAGO_FACT_ROUTE, FACTS_REQUEST_ROUTE, PLAYER_FACT_ROUTE, TEAM_FACT_ROUTE, isFromScript, parseArchipelagoFact, parsePlayerFact,
  parseTeamFact,
} from '../../../application/ports/skyblock-companion-contract.js';
import { createIslandVisits } from '../../../application/use-cases/teams/island-visits.js';
import { TripStep, createWarpTrips } from '../../../application/use-cases/teams/warp-trips.js';
import { LOBBY_SPAWN } from '../../../domain/protection/lobby.js';
import { EntryDecision } from '../../../domain/teams/island-visits.js';
import { ARRIVAL_CHECKS, ARRIVAL_CHECK_TICKS, Arrival, SLOW_FALLING_TICKS, WARMUP_TICKS, arrivalOutcome } from '../../../domain/teams/island-warp.js';
import { createFormRunner } from '../../forms/form-runner.js';
import { createTeamsForms, sayTeams } from '../../forms/teams-forms.js';
import { createCompanionModule } from '../../realm-book/companion-module.js';

const ENTRY_CHECK_TICKS = 20;
const WARMUP_CHECK_TICKS = 5;
const NOTICE_COOLDOWN_TICKS = 100;
// Loads the blocks round a home pad before a visitor lands on it (main's is skyblock_landing).
const WARP_AREA_NAME = 'skyblock_warp';
const log = createConsoleLog({ prefix: '[Gumdum Skyblock Teams]' });
let runtime = null;

// Slash command, registered before the world loads. Bedrock passes the quoted message as one string.
system.beforeEvents.startup.subscribe(({ customCommandRegistry }) => {
  customCommandRegistry.registerCommand(
    {
      name: 'skyblock:teamchat',
      description: 'Send a message to your island team',
      permissionLevel: CommandPermissionLevel.Any,
      cheatsRequired: false,
      mandatoryParameters: [{ type: CustomCommandParamType.String, name: 'message' }],
    },
    (origin, message) => {
      const player = origin.sourceEntity;
      if (player?.typeId !== 'minecraft:player' || !runtime) {
        return { status: CustomCommandStatus.Failure, message: 'Players only, once the world has loaded.' };
      }
      system.run(() => runtime.sendChat(player, message));
      return { status: CustomCommandStatus.Success };
    },
  );
});

world.afterEvents.worldLoad.subscribe(() => {
  try {
    runtime = start();
    log.info(`Gumdum Skyblock Teams ${ADDON_VERSION} ready.`);
  } catch (error) {
    log.warn(`Startup failed: ${error?.stack ?? error}`);
  }
});

function start() {
  const store = createJsonStore({ world, log });
  const visits = createIslandVisits({
    claims: createMemoryRepository(fact => fact.slot),
    rosters: createMemoryRepository(roster => roster.ownerId),
    playerFacts: createMemoryRepository(fact => fact.playerId),
    islandSettings: createIslandSettingsRepository(store, log),
    chatChoices: createChatChoiceRepository(store, log),
  });
  const bus = createCompanionBus({ system, log });
  const mover = createMover({ world, log });
  const say = sayTeams;
  const online = playerId => world.getPlayers().find(player => player.id === playerId && player.isValid) ?? null;
  const tell = (playerId, text) => online(playerId)?.sendMessage(say(text));

  function attempt(player, action) {
    try {
      return action() ?? true;
    } catch (error) {
      player.sendMessage(say(`§c${error.message}`));
      return null;
    }
  }

  // ---- warps ---------------------------------------------------------------------------------
  const trips = createWarpTrips({ visits });
  const overworld = world.getDimension('minecraft:overworld');
  const warpArea = createTickingAreaLoader({ dimension: overworld, log, name: WARP_AREA_NAME });
  warpArea.release();
  const landing = createLandingQueue({ areaLoader: warpArea, blockReader: createBlockReader({ dimension: overworld }), now: () => system.currentTick, log });
  system.runInterval(() => {
    try {
      landing.tick();
    } catch (error) {
      log.warn(`Warp landing: ${error?.stack ?? error}`);
    }
  }, 1);

  function startWarp(player, ownerId) {
    if (attempt(player, () => trips.request({ playerId: player.id, ownerId, position: player.location, dimensionId: player.dimension.id, now: system.currentTick }))) {
      player.sendMessage(say(`§fWarping to ${visits.ownerNameOf(ownerId)}'s island in ${Math.round(WARMUP_TICKS / 20)} seconds. Stand still…`));
    }
  }

  function startReturn(player) {
    if (attempt(player, () => trips.requestReturn({ playerId: player.id, position: player.location, now: system.currentTick }))) {
      player.sendMessage(say(`§fReturning to where you warped from in ${Math.round(WARMUP_TICKS / 20)} seconds. Stand still…`));
    }
  }

  function cancelWarp(playerId, reason) {
    if (trips.cancel(playerId)) {
      tell(playerId, `§7Warp cancelled: ${reason}.`);
    }
  }

  // Every island's warp is its home pad (domain/islands/home-pad.js). The blocks round it are read
  // (loading them first if nobody is near) before the visitor moves, so nobody lands in lava.
  function arrive(player, ownerId, warp) {
    const owner = visits.ownerNameOf(ownerId);
    landing.request({
      key: player.id,
      pad: warp.pad,
      done: result => {
        if (!player.isValid) {
          return;
        }
        if (result.status === LandingResult.TIMEOUT) {
          player.sendMessage(say(`§c${owner}'s island did not load in time. Try again in a moment.`));
          return;
        }
        if (result.status !== LandingResult.FOUND) {
          player.sendMessage(say(`§cThere is nowhere safe to land on ${owner}'s island right now.`));
          tell(ownerId, '§eA visitor could not land: your home pad (the bedrock block) is covered and there is no safe spot near it. Clear the blocks round it.');
          return;
        }
        const origin = { location: { ...player.location }, dimension: player.dimension };
        const yaw = player.getRotation?.()?.y ?? 0;
        if (!mover.move(player, standOn(result.floor), { slowFallingTicks: SLOW_FALLING_TICKS })) {
          return;
        }
        trips.left(player.id, { position: origin.location, dimensionId: origin.dimension?.id ?? 'minecraft:overworld', yaw, destinationSlot: warp.slot });
        player.sendMessage(say(`§aWelcome to §f${owner}'s§a island. §7Return in Visit Islands takes you back.`));
        if (!result.onPad) {
          tell(ownerId, '§eA visitor landed beside your home pad (the bedrock block) because it is covered or has lava or fire beside it. Clear it so visitors land on it.');
        }
      },
    });
  }

  // Back to where the last warp left from. If that spot has been built over since, the player is
  // put back where they started the return.
  function returnTo(player, point) {
    const origin = { location: { ...player.location }, dimension: player.dimension };
    if (!mover.move(player, point, { slowFallingTicks: SLOW_FALLING_TICKS })) {
      return;
    }
    player.sendMessage(say('§aBack where you warped from.'));
    let checks = 0;
    const check = () => {
      if (!player.isValid) {
        return;
      }
      checks += 1;
      const outcome = arrivalOutcome(groundAt(player.dimension, point));
      if (outcome === Arrival.WAIT && checks < ARRIVAL_CHECKS) {
        system.runTimeout(check, ARRIVAL_CHECK_TICKS);
      } else if (outcome === Arrival.UNSAFE) {
        mover.move(player, origin.location, { dimension: origin.dimension });
        player.sendMessage(say('§cThe spot you warped from is blocked or has no floor now, so you were sent back.'));
      }
    };
    system.runTimeout(check, ARRIVAL_CHECK_TICKS);
  }

  system.runInterval(() => {
    const steps = trips.advance(playerId => online(playerId)?.location ?? null, system.currentTick);
    for (const { playerId, ownerId, step, warp, message } of steps) {
      const player = online(playerId);
      if (!player) {
        continue;
      }
      if (step === TripStep.MOVED) {
        player.sendMessage(say('§7Warp cancelled: you moved.'));
      } else if (step === TripStep.GONE) {
        player.sendMessage(say(`§c${message}`));
      } else if (step === TripStep.RETURN) {
        returnTo(player, warp);
      } else {
        arrive(player, ownerId, warp);
      }
    }
  }, WARMUP_CHECK_TICKS);

  world.afterEvents.entityHurt.subscribe(({ hurtEntity }) => {
    if (hurtEntity?.typeId === 'minecraft:player') {
      cancelWarp(hurtEntity.id, 'you were hurt');
    }
  });

  // ---- visitors ------------------------------------------------------------------------------
  function sendToLobby(player) {
    return mover.move(player, LOBBY_SPAWN);
  }

  function kick(actor, ownerId, target) {
    if (!attempt(actor, () => visits.kick({ actorId: actor.id, ownerId, playerId: target.playerId, name: target.name, presence: presenceOf(world) }))) {
      return;
    }
    const visitor = online(target.playerId);
    if (visitor && sendToLobby(visitor)) {
      visitor.sendMessage(say(`§7${visits.ownerNameOf(ownerId)}'s team sent you back to the lobby.`));
      actor.sendMessage(say(`§f${target.name}§7 was sent to the lobby.`));
    } else {
      actor.sendMessage(say(`§c${target.name} could not be moved.`));
    }
  }

  function ban(actor, ownerId, target) {
    if (attempt(actor, () => visits.ban({ actorId: actor.id, ownerId, playerId: target.playerId, name: target.name }))) {
      trips.cancelTo(target.playerId, ownerId);
      actor.sendMessage(say(`§f${target.name}§7 is banned from ${visits.ownerNameOf(ownerId)}'s island.`));
    }
  }

  // playerId -> { reason, tick }: the same notice is not repeated within the cooldown, but a new
  // reason (banned rather than closed, or another island) always shows.
  const lastNotice = new Map();
  system.runInterval(() => {
    for (const { playerId, decision, ownerName } of visits.unwelcome(presenceOf(world))) {
      const player = online(playerId);
      if (!player || !sendToLobby(player)) {
        continue;
      }
      const now = system.currentTick;
      const reason = `${decision}|${ownerName}`;
      const last = lastNotice.get(playerId);
      if (last?.reason !== reason || now - last.tick >= NOTICE_COOLDOWN_TICKS) {
        lastNotice.set(playerId, { reason, tick: now });
        player.sendMessage(say(decision === EntryDecision.BANNED
          ? `§7You are banned from ${ownerName}'s island, so you were sent to the lobby.`
          : `§7${ownerName}'s island is closed to visitors, so you were sent to the lobby.`));
      }
    }
  }, ENTRY_CHECK_TICKS);

  // Each player keeps their own life (Gumdum's answer 2A); the team hears when its owner's islands
  // are retired.
  function tellRetired(fact, memberIds) {
    const owner = fact.ownerName || 'Your team owner';
    for (const playerId of memberIds) {
      online(playerId)?.sendMessage(say(`§7${owner}'s islands were retired and are locked until they are cleared. You are still on ${owner}'s team, and it carries over to their new islands.`));
    }
  }

  // ---- team chat -----------------------------------------------------------------------------
  function sendChat(player, text) {
    const chat = attempt(player, () => visits.prepareChat({ playerId: player.id, senderName: player.name, text }));
    if (chat) {
      const recipients = new Set(chat.recipients);
      for (const other of world.getPlayers()) {
        if (recipients.has(other.id)) {
          other.sendMessage(chat.line);
        }
      }
    }
  }

  // ---- Realm Book and facts ------------------------------------------------------------------
  const module = createCompanionModule({
    system,
    log,
    descriptor: {
      id: 'skyblock_teams',
      module_id: 'gumdum:skyblock_teams',
      addon_id: 'gumdum.skyblock_teams',
      title: 'Visit Islands',
      buttonLabel: 'Visit Islands',
      version: ADDON_VERSION,
      availability: 'loaded',
      summary: 'Warps, visitors, and team chat',
      icon: 'textures/items/ender_pearl',
      route: { scriptEventId: 'gumdum_skyblock:teams_open', message: 'open' },
    },
  });
  const forms = createTeamsForms({
    ui: { ActionFormData, ModalFormData, MessageFormData },
    forms: createFormRunner({ system, log }),
    system,
    world,
    visits,
    module,
    controls: {
      startWarp,
      startReturn,
      goHome: player => module.goHome(player),
      hasReturn: player => trips.hasReturn(player.id),
      kick,
      ban,
      sendChat,
      presence: () => presenceOf(world),
    },
  });

  // Main's archipelago fact with its home pad (home-pad-fact.js), where warps land.
  function parseClaim(message) {
    const fact = parseArchipelagoFact(message);
    return fact && Object.freeze({ ...fact, home: parseArchipelagoHome(message) });
  }

  system.afterEvents.scriptEventReceive.subscribe(event => {
    if (module.isDiscovery(event)) {
      module.announce();
      return;
    }
    const routes = {
      [PLAYER_FACT_ROUTE]: [parsePlayerFact, fact => visits.recordPlayer(fact)],
      [ARCHIPELAGO_FACT_ROUTE]: [parseClaim, fact => tellRetired(fact, visits.recordClaim(fact))],
      [TEAM_FACT_ROUTE]: [parseTeamFact, fact => visits.recordTeam(fact)],
    };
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
  bus.publish(FACTS_REQUEST_ROUTE, 'refresh');

  world.afterEvents.playerLeave.subscribe(({ playerId }) => {
    trips.forget(playerId);
    landing.cancel(playerId);
    lastNotice.delete(playerId);
  });

  return Object.freeze({ sendChat });
}
