// Composition root and pack entry point for gumdum_skyblock_challenges: 31 one-time challenges in
// four tiers, a daily reward with a streak, and a starter kit on a player's first run, in their
// own page of the Gumdum Realm Book. Who has an island, and which run they are on, comes from
// gumdum_skyblock_main's published facts.
import { world, system, ItemStack } from '@minecraft/server';
import { ActionFormData } from '@minecraft/server-ui';

import { ADDON_VERSION } from './version.js';
import { createJsonStore } from '../../../infrastructure/persistence/dynamic-properties/json-store.js';
import { createMemoryRepository } from '../../../infrastructure/persistence/dynamic-properties/companion-repositories.js';
import { createChallengeRecordRepository } from '../../../infrastructure/persistence/dynamic-properties/challenge-repository.js';
import { createCompanionBus } from '../../../infrastructure/bedrock/script-events/companion-bus.js';
import { createInventories, createSurroundings } from '../../../infrastructure/bedrock/players/challenge-gateways.js';
import { createCalendar } from '../../../infrastructure/bedrock/world/calendar.js';
import { createConsoleLog } from '../../../infrastructure/server/report-line.js';
import { PLAYER_FACT_ROUTE, FACTS_REQUEST_ROUTE, isFromScript, parsePlayerFact } from '../../../application/ports/skyblock-companion-contract.js';
import { createChallenges } from '../../../application/use-cases/challenges/challenges.js';
import { createFormRunner } from '../../forms/form-runner.js';
import { createChallengesForms, rewardText, sayChallenges } from '../../forms/challenges-forms.js';
import { createCompanionModule } from '../../realm-book/companion-module.js';

const CHECK_INTERVAL_TICKS = 40;
const log = createConsoleLog({ prefix: '[Gumdum Skyblock Challenges]' });

world.afterEvents.worldLoad.subscribe(() => {
  try {
    start();
    log.info(`Gumdum Skyblock Challenges ${ADDON_VERSION} ready.`);
  } catch (error) {
    log.warn(`Startup failed: ${error?.stack ?? error}`);
  }
});

function start() {
  const store = createJsonStore({ world, log });
  const challenges = createChallenges({
    challengeRecords: createChallengeRecordRepository(store, log),
    playerFacts: createMemoryRepository(fact => fact.playerId),
    calendar: createCalendar(),
    inventories: createInventories({ world, ItemStack, log }),
    surroundings: createSurroundings({ world }),
  });
  const bus = createCompanionBus({ system, log });
  const module = createCompanionModule({
    system,
    log,
    descriptor: {
      id: 'skyblock_challenges',
      module_id: 'gumdum:skyblock_challenges',
      addon_id: 'gumdum.skyblock_challenges',
      title: 'Skyblock Challenges',
      buttonLabel: 'Challenges',
      version: ADDON_VERSION,
      availability: 'loaded',
      summary: 'Challenges & daily rewards',
      icon: 'textures/items/book_writable',
      route: { scriptEventId: 'gumdum_skyblock:challenges_open', message: 'open' },
    },
  });
  const forms = createChallengesForms({
    ui: { ActionFormData },
    forms: createFormRunner({ system, log }),
    system,
    world,
    challenges,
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
          challenges.recordPlayer(fact);
        } catch (error) {
          log.warn(`Could not record player ${fact.playerId}: ${error}`);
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

  // The starter kit as soon as a first-run player has an island, and one reminder per session
  // when today's daily reward is waiting.
  const reminded = new Set();
  system.runInterval(() => {
    for (const player of world.getPlayers()) {
      try {
        const kit = challenges.giveStarterKitIfDue(player.id);
        if (kit) {
          player.sendMessage(sayChallenges(`§aWelcome! Here is your starter kit: §f${rewardText(kit)}§a. Challenges are in your Realm Book.`));
        }
        if (!reminded.has(player.id) && challenges.dailyAvailable(player.id)) {
          reminded.add(player.id);
          player.sendMessage(sayChallenges('§eYour daily reward is ready. Open the Realm Book, then Challenges.'));
        }
      } catch (error) {
        log.warn(`Challenge check failed for ${player.name}: ${error}`);
      }
    }
  }, CHECK_INTERVAL_TICKS);
  world.afterEvents.playerLeave.subscribe(({ playerId }) => reminded.delete(playerId));
}
