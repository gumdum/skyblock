// Composition root and pack entry point for gumdum_skyblock_teams: Visit Islands and warps, open
// or closed islands, visitors (kick and ban), and team chat. Islands come from
// gumdum_skyblock_main's facts and teams from gumdum_skyblock_protection's TEAM_FACTs.
import { world, system, CommandPermissionLevel, CustomCommandParamType, CustomCommandStatus } from '@minecraft/server';
import { ActionFormData, ModalFormData, MessageFormData } from '@minecraft/server-ui';

import { ADDON_VERSION } from './version.js';
import { createJsonStore } from '../../../infrastructure/persistence/dynamic-properties/json-store.js';
import { createMemoryRepository } from '../../../infrastructure/persistence/dynamic-properties/companion-repositories.js';
import { createChatChoiceRepository, createIslandSettingsRepository } from '../../../infrastructure/persistence/dynamic-properties/teams-repositories.js';
import { createCompanionBus } from '../../../infrastructure/bedrock/script-events/companion-bus.js';
import { createMover, groundAt, presenceOf } from '../../../infrastructure/bedrock/players/teams-gateways.js';
import { createConsoleLog } from '../../../infrastructure/server/report-line.js';
import {
  ARCHIPELAGO_FACT_ROUTE, FACTS_REQUEST_ROUTE, PLAYER_FACT_ROUTE, TEAM_FACT_ROUTE, isFromScript, parseArchipelagoFact, parsePlayerFact,
  parseTeamFact,
} from '../../../application/ports/skyblock-companion-contract.js';
import { createIslandVisits } from '../../../application/use-cases/teams/island-visits.js';
import { LOBBY_SPAWN } from '../../../domain/protection/lobby.js';
import { EntryDecision } from '../../../domain/teams/island-visits.js';
import {
  ARRIVAL_CHECKS, ARRIVAL_CHECK_TICKS, Ground, SLOW_FALLING_TICKS, WARMUP_TICKS, WarmupState, cooldownLeft, startWarmup, warmupState,
} from '../../../domain/teams/island-warp.js';
import { createFormRunner } from '../../forms/form-runner.js';
import { createTeamsForms, sayTeams } from '../../forms/teams-forms.js';
import { createCompanionModule } from '../../realm-book/companion-module.js';

const ENTRY_CHECK_TICKS = 20;
const WARMUP_CHECK_TICKS = 5;
const NOTICE_COOLDOWN_TICKS = 100;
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
  const warmups = new Map(); // playerId -> warmup
  const lastWarp = new Map(); // playerId -> tick

  function startWarp(player, ownerId) {
    const now = system.currentTick;
    const wait = cooldownLeft(lastWarp.get(player.id), now);
    if (wait > 0) {
      player.sendMessage(say(`§7You can warp again in ${Math.ceil(wait / 20)} seconds.`));
      return;
    }
    if (attempt(player, () => visits.warpTo({ playerId: player.id, ownerId }))) {
      warmups.set(player.id, startWarmup({ ownerId, position: player.location, now }));
      player.sendMessage(say(`§fWarping to ${visits.ownerNameOf(ownerId)}'s island in ${Math.round(WARMUP_TICKS / 20)} seconds. Stand still…`));
    }
  }

  function cancelWarp(playerId, reason) {
    if (warmups.delete(playerId)) {
      tell(playerId, `§7Warp cancelled: ${reason}.`);
    }
  }

  function arrive(player, ownerId, warp, origin) {
    lastWarp.set(player.id, system.currentTick);
    if (!mover.move(player, warp, { slowFallingTicks: SLOW_FALLING_TICKS })) {
      return;
    }
    player.sendMessage(say(`§aWelcome to §f${visits.ownerNameOf(ownerId)}'s§a island.`));
    let checks = 0;
    const check = () => {
      if (!player.isValid) {
        return;
      }
      checks += 1;
      const ground = groundAt(player.dimension, warp);
      if (ground.floor === null && checks < ARRIVAL_CHECKS) {
        system.runTimeout(check, ARRIVAL_CHECK_TICKS);
        return;
      }
      if (ground.floor !== null && ground.floor !== Ground.SOLID) {
        mover.move(player, origin.location, { dimension: origin.dimension });
        visits.breakWarp(ownerId);
        player.sendMessage(say('§cThe floor under that warp is gone, so you were sent back.'));
        tell(ownerId, '§cYour island warp lost its floor and was removed. Set a new one in Visit Islands.');
      }
    };
    system.runTimeout(check, ARRIVAL_CHECK_TICKS);
  }

  system.runInterval(() => {
    const now = system.currentTick;
    for (const [playerId, warmup] of warmups) {
      const player = online(playerId);
      if (!player) {
        warmups.delete(playerId);
        continue;
      }
      const state = warmupState(warmup, player.location, now);
      if (state === WarmupState.MOVED) {
        cancelWarp(playerId, 'you moved');
      } else if (state === WarmupState.READY) {
        warmups.delete(playerId);
        try {
          const warp = visits.warpTo({ playerId, ownerId: warmup.ownerId });
          arrive(player, warmup.ownerId, warp, { location: { ...player.location }, dimension: player.dimension });
        } catch (error) {
          player.sendMessage(say(`§c${error.message}`));
        }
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
    if (attempt(actor, () => visits.kick({ actorId: actor.id, ownerId, playerId: target.playerId, name: target.name }))) {
      const visitor = online(target.playerId);
      if (visitor && sendToLobby(visitor)) {
        visitor.sendMessage(say(`§7${visits.ownerNameOf(ownerId)}'s team sent you back to the lobby.`));
      }
      actor.sendMessage(say(`§f${target.name}§7 was sent to the lobby.`));
    }
  }

  function ban(actor, ownerId, target) {
    if (attempt(actor, () => visits.ban({ actorId: actor.id, ownerId, playerId: target.playerId, name: target.name }))) {
      warmups.get(target.playerId)?.ownerId === ownerId && warmups.delete(target.playerId);
      actor.sendMessage(say(`§f${target.name}§7 is banned from ${visits.ownerNameOf(ownerId)}'s island.`));
    }
  }

  const lastNotice = new Map();
  system.runInterval(() => {
    for (const { playerId, decision, ownerName } of visits.unwelcome(presenceOf(world))) {
      const player = online(playerId);
      if (!player || !sendToLobby(player)) {
        continue;
      }
      const now = system.currentTick;
      if (now - (lastNotice.get(playerId) ?? -NOTICE_COOLDOWN_TICKS) >= NOTICE_COOLDOWN_TICKS) {
        lastNotice.set(playerId, now);
        player.sendMessage(say(decision === EntryDecision.BANNED
          ? `§7You are banned from ${ownerName}'s island, so you were sent to the lobby.`
          : `§7${ownerName}'s island is closed to visitors, so you were sent to the lobby.`));
      }
    }
  }, ENTRY_CHECK_TICKS);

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
      kick,
      ban,
      sendChat,
      groundOf: player => groundAt(player.dimension, player.location),
      presence: () => presenceOf(world),
    },
  });

  system.afterEvents.scriptEventReceive.subscribe(event => {
    if (module.isDiscovery(event)) {
      module.announce();
      return;
    }
    const routes = {
      [PLAYER_FACT_ROUTE]: [parsePlayerFact, fact => visits.recordPlayer(fact)],
      [ARCHIPELAGO_FACT_ROUTE]: [parseArchipelagoFact, fact => visits.recordClaim(fact)],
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
    warmups.delete(playerId);
    lastNotice.delete(playerId);
  });

  return Object.freeze({ sendChat });
}
