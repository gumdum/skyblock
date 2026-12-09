// Composition root and pack entry point for gumdum_skyblock_achievements: Skyblock's own
// achievements and the Minecraft ones an add-on can see, earned again each run, each paying a
// little XP, in their own page of the Gumdum Realm Book with this run's milestones. Players, islands,
// teams, challenges, milestones, generators, and expeditions come from the other add-ons' facts.
import { world, system } from '@minecraft/server';
import { ActionFormData } from '@minecraft/server-ui';

import { ADDON_VERSION } from './version.js';
import { createJsonStore } from '../../../infrastructure/persistence/dynamic-properties/json-store.js';
import { createMemoryRepository } from '../../../infrastructure/persistence/dynamic-properties/companion-repositories.js';
import { createAchievementRecordRepository } from '../../../infrastructure/persistence/dynamic-properties/achievement-repository.js';
import { createCompanionBus } from '../../../infrastructure/bedrock/script-events/companion-bus.js';
import { createAchievementSenses } from '../../../infrastructure/bedrock/achievements/achievement-senses.js';
import { createExperiencePoints } from '../../../infrastructure/bedrock/players/experience-points.js';
import { createConsoleLog, createConsoleReporter } from '../../../infrastructure/server/report-line.js';
import {
  PLAYER_FACT_ROUTE, ARCHIPELAGO_FACT_ROUTE, TEAM_FACT_ROUTE, CHALLENGE_FACT_ROUTE, MILESTONE_FACT_ROUTE, GENERATOR_FACT_ROUTE,
  EXPEDITION_FACT_ROUTE, FACTS_REQUEST_ROUTE, isFromScript, parsePlayerFact, parseArchipelagoFact, parseTeamFact,
  parseChallengeFact, parseMilestoneFact, parseGeneratorFact, parseExpeditionFact,
} from '../../../application/ports/skyblock-companion-contract.js';
import { createAchievements } from '../../../application/use-cases/achievements/achievements.js';
import { createSheetPublisher } from '../../../application/use-cases/player-sheets/sheet-publisher.js';
import { achievementsSheet } from '../../../domain/player-sheets/achievements-sheet.js';
import { SheetPart } from '../../../domain/player-sheets/sheet.js';
import { scheduleSheets } from '../../events/sheet-schedule.js';
import { xpOf } from '../../../domain/achievements/achievement-catalog.js';
import { createFormRunner } from '../../forms/form-runner.js';
import { createAchievementsForms, createAnnouncements } from '../../forms/achievements-forms.js';
import { createCompanionModule } from '../../realm-book/companion-module.js';

// A joining player's first moments are a loading screen: chat sent then is lost.
const VISIT_DELAY_TICKS = 60;
const log = createConsoleLog({ prefix: '[Gumdum Skyblock Achievements]' });

world.afterEvents.worldLoad.subscribe(() => {
  try {
    start();
    log.info(`Gumdum Skyblock Achievements ${ADDON_VERSION} ready.`);
  } catch (error) {
    log.warn(`Startup failed: ${error?.stack ?? error}`);
  }
});

function start() {
  const store = createJsonStore({ world, log });
  const bus = createCompanionBus({ system, log });
  const achievementRecords = createAchievementRecordRepository(store, log);
  const reporter = createConsoleReporter();
  const achievements = createAchievements({
    achievementRecords,
    playerFacts: createMemoryRepository(fact => fact.playerId),
    claims: createMemoryRepository(fact => fact.slot),
    rosters: createMemoryRepository(fact => fact.ownerId),
    milestoneFacts: createMemoryRepository(fact => fact.playerId),
    time: { now: () => Date.now() },
    experience: createExperiencePoints({ world }),
    announcements: createAnnouncements({ world, log, xpOf }),
    reporter,
  });
  const module = createCompanionModule({
    system,
    log,
    descriptor: {
      id: 'skyblock_achievements',
      module_id: 'gumdum:skyblock_achievements',
      addon_id: 'gumdum.skyblock_achievements',
      title: 'Skyblock Achievements',
      buttonLabel: 'Achievements',
      version: ADDON_VERSION,
      availability: 'loaded',
      summary: 'Achievements, medals, and milestones',
      icon: 'textures/items/totem',
      route: { scriptEventId: 'gumdum_skyblock:achievements_open', message: 'open' },
    },
  });
  const forms = createAchievementsForms({
    ui: { ActionFormData },
    forms: createFormRunner({ system, log }),
    system,
    achievements,
    module,
  });

  const routes = {
    [PLAYER_FACT_ROUTE]: [parsePlayerFact, fact => achievements.recordPlayer(fact)],
    [ARCHIPELAGO_FACT_ROUTE]: [parseArchipelagoFact, fact => achievements.recordIsland(fact)],
    [TEAM_FACT_ROUTE]: [parseTeamFact, fact => achievements.recordTeam(fact)],
    [CHALLENGE_FACT_ROUTE]: [parseChallengeFact, fact => achievements.recordChallenges(fact)],
    [MILESTONE_FACT_ROUTE]: [parseMilestoneFact, fact => achievements.recordMilestones(fact)],
    [GENERATOR_FACT_ROUTE]: [parseGeneratorFact, fact => achievements.recordGenerator(fact)],
    [EXPEDITION_FACT_ROUTE]: [parseExpeditionFact, fact => achievements.recordExpedition(fact)],
  };
  system.afterEvents.scriptEventReceive.subscribe(event => {
    if (module.isDiscovery(event)) {
      module.announce();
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

  const senses = createAchievementSenses({ world, system, log, sink: achievements });
  senses.start();

  const visit = playerId => {
    try {
      achievements.visit(playerId);
    } catch (error) {
      log.warn(`Could not welcome ${playerId}: ${error}`);
    }
  };
  world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
    if (initialSpawn) {
      system.runTimeout(() => visit(player.id), VISIT_DELAY_TICKS);
    }
  });
  for (const player of world.getPlayers()) {
    visit(player.id);
  }
  bus.publish(FACTS_REQUEST_ROUTE, 'refresh');

  // This add-on's part of the gumdum.com score sheets: achievements and expeditions cleared.
  scheduleSheets({
    world,
    system,
    log,
    publisher: createSheetPublisher({ reporter }, {
      part: SheetPart.ACHIEVEMENTS,
      sheetOf: playerId => achievementsSheet(achievementRecords.get(playerId)),
      knownIds: () => achievementRecords.all().map(record => record.playerId),
    }),
  });
}
