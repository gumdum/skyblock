// Composition root and pack entry point for gumdum_skyblock_waypoints: private waypoints with a
// tracker, in their own page of the Gumdum Realm Book. The tracker line is handed to
// gumdum_skyblock_main, which owns the on-screen display.
import { world, system } from '@minecraft/server';
import { ActionFormData, ModalFormData, MessageFormData } from '@minecraft/server-ui';

import { ADDON_VERSION } from './version.js';
import { createJsonStore } from '../../../infrastructure/persistence/dynamic-properties/json-store.js';
import { createWaypointBookRepository } from '../../../infrastructure/persistence/dynamic-properties/waypoint-repository.js';
import { createCompanionBus } from '../../../infrastructure/bedrock/script-events/companion-bus.js';
import { createConsoleLog } from '../../../infrastructure/server/report-line.js';
import { HUD_SEGMENT_ROUTE, PLAYER_FACT_ROUTE, FACTS_REQUEST_ROUTE, isFromScript, parsePlayerFact } from '../../../application/ports/skyblock-companion-contract.js';
import { createWaypoints } from '../../../application/use-cases/waypoints/waypoints.js';
import { createFormRunner } from '../../forms/form-runner.js';
import { createWaypointsForms, trackerText, sayWaypoints } from '../../forms/waypoints-forms.js';
import { createCompanionModule } from '../../realm-book/companion-module.js';

export const SEGMENT_SOURCE = 'waypoints';
const TRACKER_INTERVAL_TICKS = 10;
const log = createConsoleLog({ prefix: '[Gumdum Skyblock Waypoints]' });

world.afterEvents.worldLoad.subscribe(() => {
  try {
    start();
    log.info(`Gumdum Skyblock Waypoints ${ADDON_VERSION} ready.`);
  } catch (error) {
    log.warn(`Startup failed: ${error?.stack ?? error}`);
  }
});

function start() {
  const store = createJsonStore({ world, log });
  const waypoints = createWaypoints({ waypointBooks: createWaypointBookRepository(store, log) });
  const bus = createCompanionBus({ system, log });
  const module = createCompanionModule({
    system,
    log,
    descriptor: {
      id: 'skyblock_waypoints',
      module_id: 'gumdum:skyblock_waypoints',
      addon_id: 'gumdum.skyblock_waypoints',
      title: 'Skyblock Waypoints',
      buttonLabel: 'Waypoints',
      version: ADDON_VERSION,
      availability: 'loaded',
      summary: 'Save spots & follow the arrow',
      icon: 'textures/items/compass_item',
      route: { scriptEventId: 'gumdum_skyblock:waypoints_open', message: 'open' },
    },
  });
  const forms = createWaypointsForms({
    ui: { ActionFormData, ModalFormData, MessageFormData },
    forms: createFormRunner({ system, log }),
    system,
    waypoints,
    module,
    log,
  });

  system.afterEvents.scriptEventReceive.subscribe(event => {
    if (module.isDiscovery(event)) {
      module.announce();
      return;
    }
    if (event.id === PLAYER_FACT_ROUTE && isFromScript(event)) {
      const fact = parsePlayerFact(event.message);
      if (fact?.active) {
        try {
          const cleared = waypoints.recordRun(fact.playerId, fact.run);
          if (cleared > 0) {
            world.getPlayers().find(player => player.id === fact.playerId)
              ?.sendMessage(sayWaypoints(`§7Fresh start: your ${cleared} old waypoint${cleared === 1 ? '' : 's'} went with your old islands.`));
          }
        } catch (error) {
          log.warn(`Could not record the run for ${fact.playerId}: ${error}`);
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

  // The tracker line: sent while there is something to show, cleared once when it goes away.
  const showing = new Set();
  system.runInterval(() => {
    for (const player of world.getPlayers()) {
      try {
        const reading = waypoints.reading(player.id, {
          position: player.location,
          yaw: player.getRotation().y,
          dimension: player.dimension.id,
        });
        if (reading) {
          bus.publish(HUD_SEGMENT_ROUTE, { playerId: player.id, source: SEGMENT_SOURCE, text: trackerText(reading) });
          showing.add(player.id);
        } else if (showing.delete(player.id)) {
          bus.publish(HUD_SEGMENT_ROUTE, { playerId: player.id, source: SEGMENT_SOURCE, text: '' });
        }
      } catch (error) {
        log.warn(`Tracker failed for ${player.name}: ${error}`);
      }
    }
  }, TRACKER_INTERVAL_TICKS);
  world.afterEvents.playerLeave.subscribe(({ playerId }) => showing.delete(playerId));
}
