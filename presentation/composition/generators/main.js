// Composition root and pack entry point for gumdum_skyblock_generators: cobblestone and stone
// generators on your islands and in your expedition copies sometimes make ore, with better odds at
// each of five tiers, upgraded from their own page in the Gumdum Realm Book. Owners and runs come
// from gumdum_skyblock_main.
//
// Stable Bedrock scripts have no "block formed" event, so when a player mines a generator block
// the add-on watches that one spot until a new block forms there by itself.
import { world, system, ItemStack } from '@minecraft/server';
import { ActionFormData, MessageFormData } from '@minecraft/server-ui';

import { ADDON_VERSION } from './version.js';
import { createJsonStore } from '../../../infrastructure/persistence/dynamic-properties/json-store.js';
import { createMemoryRepository } from '../../../infrastructure/persistence/dynamic-properties/companion-repositories.js';
import { createGeneratorRecordRepository } from '../../../infrastructure/persistence/dynamic-properties/generator-repository.js';
import { createCompanionBus } from '../../../infrastructure/bedrock/script-events/companion-bus.js';
import { createCarried } from '../../../infrastructure/bedrock/players/generator-gateways.js';
import { createConsoleLog, createConsoleReporter } from '../../../infrastructure/server/report-line.js';
import {
  PLAYER_FACT_ROUTE, ARCHIPELAGO_FACT_ROUTE, FACTS_REQUEST_ROUTE, isFromScript, parsePlayerFact, parseArchipelagoFact,
} from '../../../application/ports/skyblock-companion-contract.js';
import { createGenerators } from '../../../application/use-cases/generators/generators.js';
import { createSheetPublisher } from '../../../application/use-cases/player-sheets/sheet-publisher.js';
import { generatorSheet } from '../../../domain/player-sheets/generator-sheet.js';
import { SheetPart } from '../../../domain/player-sheets/sheet.js';
import { scheduleSheets } from '../../events/sheet-schedule.js';
import { WATCH_TICKS, isGeneratorBlock, formedNaturally } from '../../../domain/generators/generator-spot.js';
import { createFormRunner } from '../../forms/form-runner.js';
import { createGeneratorsForms } from '../../forms/generators-forms.js';
import { createCompanionModule } from '../../realm-book/companion-module.js';

const WATCH_INTERVAL_TICKS = 2;
const FACES = Object.freeze([[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]);
const log = createConsoleLog({ prefix: '[Gumdum Skyblock Generators]' });

world.afterEvents.worldLoad.subscribe(() => {
  try {
    start();
    log.info(`Gumdum Skyblock Generators ${ADDON_VERSION} ready.`);
  } catch (error) {
    log.warn(`Startup failed: ${error?.stack ?? error}`);
  }
});

const keyOf = (dimensionId, { x, y, z }) => `${dimensionId}|${x}|${y}|${z}`;

function start() {
  const store = createJsonStore({ world, log });
  const bus = createCompanionBus({ system, log });
  const generatorRecords = createGeneratorRecordRepository(store, log);
  const reporter = createConsoleReporter();
  const generators = createGenerators({
    generatorRecords,
    playerFacts: createMemoryRepository(fact => fact.playerId),
    claims: createMemoryRepository(fact => fact.slot),
    carried: createCarried({ world, ItemStack, log }),
    random: { next: () => Math.random() },
    reporter,
    companionBus: bus,
  });
  const module = createCompanionModule({
    system,
    log,
    descriptor: {
      id: 'skyblock_generators',
      module_id: 'gumdum:skyblock_generators',
      addon_id: 'gumdum.skyblock_generators',
      title: 'Skyblock Ore Generators',
      buttonLabel: 'Ore Generator',
      version: ADDON_VERSION,
      availability: 'loaded',
      summary: 'Upgrade your generator for ores',
      icon: 'textures/blocks/diamond_ore',
      route: { scriptEventId: 'gumdum_skyblock:generators_open', message: 'open' },
    },
  });
  const forms = createGeneratorsForms({
    ui: { ActionFormData, MessageFormData },
    forms: createFormRunner({ system, log }),
    system,
    world,
    generators,
    module,
  });

  system.afterEvents.scriptEventReceive.subscribe(event => {
    if (module.isDiscovery(event)) {
      module.announce();
      return;
    }
    if (event.id === PLAYER_FACT_ROUTE && isFromScript(event)) {
      const fact = parsePlayerFact(event.message);
      if (fact) {
        try {
          generators.recordPlayer(fact);
        } catch (error) {
          log.warn(`Could not record player ${fact.playerId}: ${error}`);
        }
      }
      return;
    }
    if (event.id === ARCHIPELAGO_FACT_ROUTE && isFromScript(event)) {
      const fact = parseArchipelagoFact(event.message);
      if (fact) {
        generators.recordIsland(fact);
      }
      return;
    }
    if (event.id === FACTS_REQUEST_ROUTE && isFromScript(event)) {
      generators.publishTiers();
      return;
    }
    if (event.id === 'skyblock_generators:status') {
      // Operator tool: only from the server console.
      if (event.sourceType === 'Server') {
        system.run(() => logStatus());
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
  generators.publishTiers();

  // Spots a player just mined, waiting for the generator to make a new block.
  const watches = new Map();
  // Since startup, for the operator status line.
  const counts = { generatorBreaks: 0, watched: 0, formed: 0, early: 0, expired: 0, ores: {} };

  function logStatus() {
    const view = generators.describe();
    const ores = Object.entries(counts.ores).map(([id, count]) => `${id.replace('minecraft:', '')} ${count}`).join(', ') || 'none';
    log.info(`status: ${view.claims} island facts (${view.liveClaims} live), ${view.playerFacts} player facts, ${view.owners.length} records; since start: ${counts.generatorBreaks} generator blocks mined, ${counts.watched} watched, ${counts.formed} formed, ${counts.early} too early, ${counts.expired} expired, ores ${ores}`);
    for (const owner of view.owners) {
      log.info(`status: ${owner.name || owner.playerId} tier ${owner.tier} saved for run ${owner.run} slot ${owner.slot}; now run ${owner.factRun} slot ${owner.factSlot}; owns ${owner.ownedSlots.join(' ') || 'nothing'}; generator tier there ${owner.appliedTiers.join(' ') || '-'}`);
    }
  }

  world.afterEvents.playerBreakBlock.subscribe(event => {
    try {
      const brokenTypeId = event.brokenBlockPermutation?.type?.id;
      if (!isGeneratorBlock(brokenTypeId)) {
        return;
      }
      counts.generatorBreaks += 1;
      const { dimension, block } = event;
      const { x, y, z } = block.location;
      const neighbourTypes = FACES.map(([dx, dy, dz]) => {
        try {
          return dimension.getBlock({ x: x + dx, y: y + dy, z: z + dz })?.typeId;
        } catch {
          return undefined;
        }
      });
      const minerId = event.player?.id ?? null;
      if (generators.shouldWatch({ brokenTypeId, neighbourTypes, position: { x, y, z }, dimensionId: dimension.id, minerId })) {
        watches.set(keyOf(dimension.id, { x, y, z }), { dimension, location: { x, y, z }, minedAt: system.currentTick, minerId });
        counts.watched += 1;
      }
    } catch (error) {
      log.warn(`Generator check failed: ${error}`);
    }
  });

  // A block a player puts in the spot is theirs, not the generator's.
  world.afterEvents.playerPlaceBlock.subscribe(({ block }) => {
    watches.delete(keyOf(block.dimension.id, block.location));
  });

  system.runInterval(() => {
    const now = system.currentTick;
    for (const [key, watch] of watches) {
      const elapsed = now - watch.minedAt;
      if (elapsed > WATCH_TICKS) {
        watches.delete(key);
        counts.expired += 1;
        continue;
      }
      let block;
      try {
        block = watch.dimension.getBlock(watch.location);
      } catch {
        watches.delete(key);
        continue;
      }
      if (!block || !isGeneratorBlock(block.typeId)) {
        continue;
      }
      watches.delete(key);
      if (!formedNaturally(elapsed)) {
        counts.early += 1;
        continue;
      }
      counts.formed += 1;
      try {
        const ore = generators.formed({ position: watch.location, dimensionId: watch.dimension.id, minerId: watch.minerId });
        if (ore) {
          block.setType(ore);
          counts.ores[ore] = (counts.ores[ore] ?? 0) + 1;
        }
      } catch (error) {
        log.warn(`Could not make ore at ${key}: ${error}`);
      }
    }
  }, WATCH_INTERVAL_TICKS);
  // This add-on's part of the gumdum.com score sheets: the generator's tier this run.
  scheduleSheets({
    world,
    system,
    log,
    publisher: createSheetPublisher({ reporter }, {
      part: SheetPart.GENERATOR,
      sheetOf: playerId => generatorSheet(generatorRecords.get(playerId)),
      knownIds: () => generatorRecords.all().map(record => record.playerId),
    }),
  });
}
