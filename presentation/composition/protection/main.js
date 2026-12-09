// Composition root and pack entry point for gumdum_skyblock_protection: only an island's owner
// and their team (members and co-owners) may build, break, or use blocks around that archipelago.
// Who owns which island comes from gumdum_skyblock_main's published facts; every team change is
// published as a TEAM_FACT for the other companions.
import { world, system } from '@minecraft/server';
import { ActionFormData, ModalFormData, MessageFormData } from '@minecraft/server-ui';

import { ADDON_VERSION } from './version.js';
import { createJsonStore } from '../../../infrastructure/persistence/dynamic-properties/json-store.js';
import { createClaimRepository, createRosterRepository } from '../../../infrastructure/persistence/dynamic-properties/companion-repositories.js';
import { createCompanionBus } from '../../../infrastructure/bedrock/script-events/companion-bus.js';
import { createConsoleLog, createConsoleReporter } from '../../../infrastructure/server/report-line.js';
import { createSheetPublisher } from '../../../application/use-cases/player-sheets/sheet-publisher.js';
import { playersOnTeams, teamSheet } from '../../../domain/player-sheets/team-sheet.js';
import { SheetPart } from '../../../domain/player-sheets/sheet.js';
import { scheduleSheets } from '../../events/sheet-schedule.js';
import { ARCHIPELAGO_FACT_ROUTE, FACTS_REQUEST_ROUTE, isFromScript, parseArchipelagoFact } from '../../../application/ports/skyblock-companion-contract.js';
import { createIslandProtection } from '../../../application/use-cases/island-protection/island-protection.js';
import { ClaimDecision } from '../../../domain/protection/island-claims.js';
import { createFormRunner } from '../../forms/form-runner.js';
import { createProtectionForms, sayProtection } from '../../forms/protection-forms.js';
import { createCompanionModule } from '../../realm-book/companion-module.js';

const WARNING_COOLDOWN_TICKS = 40;
// Direction values from @minecraft/server.
const FACE_OFFSETS = Object.freeze({ Up: [0, 1, 0], Down: [0, -1, 0], North: [0, 0, -1], South: [0, 0, 1], East: [1, 0, 0], West: [-1, 0, 0] });
const log = createConsoleLog({ prefix: '[Gumdum Skyblock Protection]' });

world.afterEvents.worldLoad.subscribe(() => {
  try {
    start();
    log.info(`Gumdum Skyblock Protection ${ADDON_VERSION} ready.`);
  } catch (error) {
    log.warn(`Startup failed: ${error?.stack ?? error}`);
  }
});

function start() {
  const store = createJsonStore({ world, log });
  const bus = createCompanionBus({ system, log });
  const claims = createClaimRepository(store, log);
  const rosters = createRosterRepository(store, log);
  // This add-on's part of the gumdum.com score sheets: the team each player plays on now. Everyone
  // a team change moves is reported at once.
  let sheets = null;
  const protection = createIslandProtection({
    claims,
    rosters,
    companionBus: bus,
    teamChanged: (before, after) => system.run(() => playersOnTeams(before, after).forEach(playerId => sheets?.report(playerId))),
  });
  sheets = createSheetPublisher({ reporter: createConsoleReporter() }, {
    part: SheetPart.TEAM,
    sheetOf: playerId => teamSheet(rosters.all().map(roster => protection.rosterOf(roster.ownerId)), playerId),
    knownIds: () => [...claims.all().map(claim => claim.ownerId), ...rosters.all().flatMap(roster => playersOnTeams(roster))],
  });
  scheduleSheets({ world, system, log, publisher: sheets });
  const module = createCompanionModule({
    system,
    log,
    descriptor: {
      id: 'skyblock_protection',
      module_id: 'gumdum:skyblock_protection',
      addon_id: 'gumdum.skyblock_protection',
      title: 'Island Team',
      buttonLabel: 'Island Team',
      version: ADDON_VERSION,
      availability: 'loaded',
      summary: 'Your team, invites, and roles',
      icon: 'textures/ui/lock',
      route: { scriptEventId: 'gumdum_skyblock:protection_open', message: 'open' },
    },
  });
  const forms = createProtectionForms({
    ui: { ActionFormData, ModalFormData, MessageFormData },
    forms: createFormRunner({ system, log }),
    system,
    world,
    protection,
    module,
  });

  system.afterEvents.scriptEventReceive.subscribe(event => {
    if (module.isDiscovery(event)) {
      module.announce();
      return;
    }
    if (event.id === ARCHIPELAGO_FACT_ROUTE && isFromScript(event)) {
      const fact = parseArchipelagoFact(event.message);
      if (fact) {
        try {
          protection.recordClaim(fact);
        } catch (error) {
          log.warn(`Could not record island ${fact.slot}: ${error}`);
        }
      }
      return;
    }
    if (event.id === FACTS_REQUEST_ROUTE && isFromScript(event)) {
      protection.publishAll();
      return;
    }
    const player = module.openRequestFrom(event);
    if (player) {
      system.run(() => forms.open(player));
    }
  });
  module.start();
  bus.publish(FACTS_REQUEST_ROUTE, 'refresh');
  protection.publishAll();

  const lastWarning = new Map();
  function guard(event, player, target) {
    if (!player || !target?.location || !target.dimension) {
      return;
    }
    const result = protection.check({ actorId: player.id, position: target.location, dimensionId: target.dimension.id });
    if (result.allowed) {
      return;
    }
    event.cancel = true;
    const now = system.currentTick;
    if (now - (lastWarning.get(player.id) ?? -WARNING_COOLDOWN_TICKS) >= WARNING_COOLDOWN_TICKS) {
      lastWarning.set(player.id, now);
      const owner = result.ownerName || 'another player';
      const text = result.decision === ClaimDecision.LOCKED
        ? '§7These islands are retired and locked. They will be cleared away soon.'
        : `§7This is §f${owner}§7's island. Ask them to invite you to their team.`;
      system.run(() => player.sendMessage(sayProtection(text)));
    }
  }

  // Before-events are read-only: guard() only reads the in-memory claim and trust caches.
  // Stable Bedrock has no before-event for placing a block; placing (and pouring a bucket) starts
  // as an interaction with the clicked block, so the block in front of the clicked face is
  // guarded too. That stops placing across a claim border from outside it.
  world.beforeEvents.playerBreakBlock.subscribe(event => guard(event, event.player, event.block));
  world.beforeEvents.playerInteractWithBlock.subscribe(event => {
    guard(event, event.player, event.block);
    const offset = FACE_OFFSETS[event.blockFace];
    if (!event.cancel && event.itemStack && offset && event.block?.location) {
      const { x, y, z } = event.block.location;
      guard(event, event.player, { location: { x: x + offset[0], y: y + offset[1], z: z + offset[2] }, dimension: event.block.dimension });
    }
  });
  world.beforeEvents.playerInteractWithEntity.subscribe(event => {
    if (event.target?.typeId !== 'minecraft:player') {
      guard(event, event.player, event.target);
    }
  });
  world.afterEvents.playerLeave.subscribe(({ playerId }) => {
    lastWarning.delete(playerId);
    protection.dropInvitesOf(playerId);
  });
}
