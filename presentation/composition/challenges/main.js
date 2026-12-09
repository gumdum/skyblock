// Composition root and pack entry point for gumdum_skyblock_challenges: 31 one-time challenges in
// four tiers, Rank Up (experience levels for each tier's title), a daily reward with a streak, and a starter kit on every run, in their
// own page of the Gumdum Realm Book. Who has an island, and which run they are on, comes from
// gumdum_skyblock_main's published facts.
import { world, system, ItemStack, BlockVolume } from '@minecraft/server';
import { ActionFormData } from '@minecraft/server-ui';

import { ADDON_VERSION } from './version.js';
import { createJsonStore } from '../../../infrastructure/persistence/dynamic-properties/json-store.js';
import { createMemoryRepository } from '../../../infrastructure/persistence/dynamic-properties/companion-repositories.js';
import { createChallengeRecordRepository } from '../../../infrastructure/persistence/dynamic-properties/challenge-repository.js';
import { createCompanionBus } from '../../../infrastructure/bedrock/script-events/companion-bus.js';
import { createExperience, createInventories, createSurroundings } from '../../../infrastructure/bedrock/players/challenge-gateways.js';
import { createCalendar } from '../../../infrastructure/bedrock/world/calendar.js';
import { createConsoleLog, createConsoleReporter } from '../../../infrastructure/server/report-line.js';
import { createSheetPublisher } from '../../../application/use-cases/player-sheets/sheet-publisher.js';
import { challengesSheet } from '../../../domain/player-sheets/challenges-sheet.js';
import { SheetPart } from '../../../domain/player-sheets/sheet.js';
import { scheduleSheets } from '../../events/sheet-schedule.js';
import { PLAYER_FACT_ROUTE, FACTS_REQUEST_ROUTE, HUD_SEGMENT_ROUTE, isFromScript, parsePlayerFact } from '../../../application/ports/skyblock-companion-contract.js';
import { createChallenges } from '../../../application/use-cases/challenges/challenges.js';
import { createFormRunner } from '../../forms/form-runner.js';
import { createChallengesForms, rewardText, sayChallenges } from '../../forms/challenges-forms.js';
import { createCompanionModule } from '../../realm-book/companion-module.js';
import { createDailyReminder } from '../../hud/daily-reminder.js';

const CHECK_INTERVAL_TICKS = 40;
const SEGMENT_SOURCE = 'challenges';
const DAILY_LINE = '§eDaily reward ready§7: Realm Book > Challenges';
const DAILY_SOUND = 'random.orb';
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
  const bus = createCompanionBus({ system, log });
  const challengeRecords = createChallengeRecordRepository(store, log);
  const calendar = createCalendar();
  const challenges = createChallenges({
    challengeRecords,
    playerFacts: createMemoryRepository(fact => fact.playerId),
    calendar,
    inventories: createInventories({ world, ItemStack, log }),
    surroundings: createSurroundings({ world, BlockVolume, log }),
    experience: createExperience({ world }),
    companionBus: bus,
  });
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
    if (event.id === FACTS_REQUEST_ROUTE && isFromScript(event)) {
      challenges.publishAll();
      return;
    }
    // Operator tool, server console only: scriptevent skyblock_challenges:complete-all <name>
    if (event.id === 'skyblock_challenges:complete-all') {
      if (event.sourceType === 'Server') {
        system.run(() => {
          try {
            const done = challenges.completeEverything(event.message);
            log.info(`complete-all: ${done.name} has ${done.completed} challenges done and ranked up ${done.ranks.join(', ')}.`);
          } catch (error) {
            log.warn(`complete-all: ${error?.message ?? error}`);
          }
        });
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
  challenges.publishAll();

  // The starter kit as soon as a player's run has an island, and the daily reward reminder once
  // per session: after arrival has settled, in chat with a chime and on the on-screen display.
  const reminder = createDailyReminder();
  system.runInterval(() => {
    for (const player of world.getPlayers()) {
      try {
        const kit = challenges.giveStarterKitIfDue(player.id);
        if (kit) {
          player.sendMessage(sayChallenges(`§aHere is your starter kit: §f${rewardText(kit)}§a. Challenges are in your Realm Book.`));
          log.info(`Starter kit given to ${player.name}.`);
        }
        const step = reminder.check(player.id, system.currentTick, {
          hasIsland: challenges.hasIsland(player.id),
          dailyAvailable: challenges.dailyAvailable(player.id),
        });
        if (step.announce) {
          player.sendMessage(sayChallenges('§eYour daily reward is ready. Open the Realm Book, then Challenges.'));
          try {
            player.playSound?.(DAILY_SOUND);
          } catch {
            // A missing sound never blocks the reminder.
          }
          log.info(`Daily reward reminder shown to ${player.name}.`);
        }
        if (step.hud) {
          bus.publish(HUD_SEGMENT_ROUTE, { playerId: player.id, source: SEGMENT_SOURCE, text: DAILY_LINE });
        } else if (step.clear) {
          bus.publish(HUD_SEGMENT_ROUTE, { playerId: player.id, source: SEGMENT_SOURCE, text: '' });
        }
      } catch (error) {
        log.warn(`Challenge check failed for ${player.name}: ${error}`);
      }
    }
  }, CHECK_INTERVAL_TICKS);
  world.afterEvents.playerLeave.subscribe(({ playerId }) => reminder.forget(playerId));

  // This add-on's part of the gumdum.com score sheets: rank, challenges, and the daily streak.
  scheduleSheets({
    world,
    system,
    log,
    publisher: createSheetPublisher({ reporter: createConsoleReporter() }, {
      part: SheetPart.CHALLENGES,
      sheetOf: playerId => challengesSheet(challengeRecords.get(playerId), calendar.today()),
      knownIds: () => challengeRecords.all().map(record => record.playerId),
    }),
  });
}
