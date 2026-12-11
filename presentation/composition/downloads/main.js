// Composition root and pack entry point for gumdum_skyblock_downloads: the Download My Islands page
// in the Gumdum Realm Book (Gumdum, 2026-12-10). A player picks whose islands, Survival or
// Hardcore, and which night's copy, and gets a one-time code for gumdum.com. Each code's SHA-256
// goes to the server log as a report line for the server's exporter; the add-on itself never talks to the
// network or reads a file.
import { world, system } from '@minecraft/server';
import { ActionFormData, ModalFormData } from '@minecraft/server-ui';

import { ADDON_VERSION } from './version.js';
import { createJsonStore } from '../../../infrastructure/persistence/dynamic-properties/json-store.js';
import { createMemoryRepository } from '../../../infrastructure/persistence/dynamic-properties/companion-repositories.js';
import { createDownloadRecordRepository } from '../../../infrastructure/persistence/dynamic-properties/download-repository.js';
import { createCompanionBus } from '../../../infrastructure/bedrock/script-events/companion-bus.js';
import { createConsoleLog, createConsoleReporter } from '../../../infrastructure/server/report-line.js';
import { createSha256Hasher } from '../../../infrastructure/security/sha256.js';
import {
  FACTS_REQUEST_ROUTE, PLAYER_FACT_ROUTE, TEAM_FACT_ROUTE, isFromScript, parsePlayerFact, parseTeamFact,
} from '../../../application/ports/skyblock-companion-contract.js';
import { createIslandDownloads } from '../../../application/use-cases/island-downloads/island-downloads.js';
import { createFormRunner } from '../../forms/form-runner.js';
import { createIslandDownloadForms } from '../../forms/island-download-forms.js';
import { createCompanionModule } from '../../realm-book/companion-module.js';

const log = createConsoleLog({ prefix: '[Gumdum Skyblock Downloads]' });

world.afterEvents.worldLoad.subscribe(() => {
  try {
    start();
    log.info(`Gumdum Skyblock Downloads ${ADDON_VERSION} ready.`);
  } catch (error) {
    log.warn(`Startup failed: ${error?.stack ?? error}`);
  }
});

function start() {
  const store = createJsonStore({ world, log });
  const downloads = createIslandDownloads({
    downloadRecords: createDownloadRecordRepository(store, log),
    teamFacts: createMemoryRepository(fact => fact.ownerId),
    playerFacts: createMemoryRepository(fact => fact.playerId),
    random: { next: () => Math.random() },
    time: { now: () => Date.now() },
    hasher: createSha256Hasher(),
    reporter: createConsoleReporter(),
  });
  const bus = createCompanionBus({ system, log });
  const module = createCompanionModule({
    system,
    log,
    descriptor: {
      id: 'skyblock_downloads',
      module_id: 'gumdum:skyblock_downloads',
      addon_id: 'gumdum.skyblock_downloads',
      title: 'Download My Islands',
      buttonLabel: 'Download My Islands',
      version: ADDON_VERSION,
      availability: 'loaded',
      summary: 'Take your islands home as a world',
      icon: 'textures/items/map_filled',
      route: { scriptEventId: 'gumdum_skyblock:downloads_open', message: 'open' },
    },
  });
  const forms = createIslandDownloadForms({
    ui: { ActionFormData, ModalFormData },
    forms: createFormRunner({ system, log }),
    system,
    downloads,
    module,
    log,
  });

  const facts = {
    [PLAYER_FACT_ROUTE]: [parsePlayerFact, fact => downloads.recordPlayer(fact)],
    [TEAM_FACT_ROUTE]: [parseTeamFact, fact => downloads.recordTeam(fact)],
  };
  system.afterEvents.scriptEventReceive.subscribe(event => {
    if (module.isDiscovery(event)) {
      module.announce();
      return;
    }
    const handler = facts[event.id];
    if (handler) {
      if (isFromScript(event)) {
        const fact = handler[0](event.message);
        if (fact) {
          handler[1](fact);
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
}
