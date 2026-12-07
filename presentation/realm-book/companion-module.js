// A companion add-on's entry in the Gumdum Realm Book: it announces itself over the shared shell
// contract (and again whenever the book asks), and opens its page when the book routes a player
// to it.
import { MODULE_DISCOVERY_ROUTE, MODULE_REGISTRATION_ROUTE } from '../../application/ports/gumdum-shell-contract.js';
import { BOOK_OPEN_ROUTE, GO_HOME_ROUTE } from '../../application/ports/skyblock-companion-contract.js';

export const ANNOUNCE_INTERVAL_TICKS = 600;

export function createCompanionModule({ system, descriptor, log }) {
  function announce() {
    try {
      system.sendScriptEvent(MODULE_REGISTRATION_ROUTE, JSON.stringify({ ...descriptor, lastSeenTick: system.currentTick }));
    } catch (error) {
      log.warn(`Could not announce ${descriptor.id}: ${error}`);
    }
  }

  return Object.freeze({
    descriptor,
    announce,
    start() {
      announce();
      system.runInterval(announce, ANNOUNCE_INTERVAL_TICKS);
    },
    isDiscovery: event => event?.id === MODULE_DISCOVERY_ROUTE,
    // The player who asked for this module's page, or null.
    openRequestFrom(event) {
      const player = event?.sourceEntity;
      return event?.id === descriptor.route.scriptEventId && player?.typeId === 'minecraft:player' ? player : null;
    },
    // Home to the player's own island; main decides whether they may go (Survival only).
    goHome(player) {
      system.run(() => {
        try {
          player.runCommand(`scriptevent ${GO_HOME_ROUTE} home`);
        } catch (error) {
          log.warn(`Could not send ${player?.name} home: ${error}`);
        }
      });
    },
    // Back to the Realm Book hub (owned by gumdum_skyblock_main).
    backToBook(player) {
      system.run(() => {
        try {
          player.runCommand(`scriptevent ${BOOK_OPEN_ROUTE} open`);
        } catch (error) {
          log.warn(`Could not reopen the Realm Book for ${player?.name}: ${error}`);
        }
      });
    },
  });
}
