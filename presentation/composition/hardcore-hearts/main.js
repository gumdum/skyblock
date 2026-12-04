// Composition root and pack entry point for gumdum_skyblock_hardcore_hearts: Hardcore players see
// hardcore hearts, Survival players never do. The script sends each Hardcore player a hidden
// title describing their hearts; the resource pack hides the vanilla hearts and draws the
// hardcore ones from that title. Who is Hardcore comes from gumdum_skyblock_main's facts.
// The token takes over the title slot: a real /title sent to a Hardcore player replaces it and
// brings vanilla hearts back until the next refresh, and the next refresh replaces that title.
import { world, system } from '@minecraft/server';

import { ADDON_VERSION } from './version.js';
import { createMemoryRepository } from '../../../infrastructure/persistence/dynamic-properties/companion-repositories.js';
import { createCompanionBus } from '../../../infrastructure/bedrock/script-events/companion-bus.js';
import { createConsoleLog } from '../../../infrastructure/server/report-line.js';
import { PLAYER_FACT_ROUTE, FACTS_REQUEST_ROUTE, isFromScript, parsePlayerFact } from '../../../application/ports/skyblock-companion-contract.js';
import { createHardcoreHearts } from '../../../application/use-cases/hardcore-hearts/hardcore-hearts.js';
import { encodeHeartRow, HEARTS_OFF } from '../../hud/hardcore-hearts-token.js';

const CHECK_INTERVAL_TICKS = 4;
// The hidden title stays up for a minute and is refreshed well before it runs out.
const TITLE_STAY_TICKS = 1200;
const REFRESH_TICKS = 400;
const log = createConsoleLog({ prefix: '[Gumdum Skyblock Hardcore Hearts]' });

world.afterEvents.worldLoad.subscribe(() => {
  try {
    start();
    log.info(`Gumdum Skyblock Hardcore Hearts ${ADDON_VERSION} ready.`);
  } catch (error) {
    log.warn(`Startup failed: ${error?.stack ?? error}`);
  }
});

function vitalsOf(player) {
  const health = player.getComponent('minecraft:health');
  const has = id => {
    try {
      return Boolean(player.getEffect(id));
    } catch {
      return false;
    }
  };
  return {
    health: health?.currentValue,
    maxHealth: health?.effectiveMax,
    poisoned: has('poison') || has('fatal_poison'),
    withered: has('wither'),
    absorbing: has('absorption'),
  };
}

function start() {
  const hearts = createHardcoreHearts({ playerFacts: createMemoryRepository(fact => fact.playerId) });
  const bus = createCompanionBus({ system, log });

  system.afterEvents.scriptEventReceive.subscribe(event => {
    if (event.id === PLAYER_FACT_ROUTE && isFromScript(event)) {
      const fact = parsePlayerFact(event.message);
      if (fact) {
        hearts.recordPlayer(fact);
      }
    }
  });
  bus.publish(FACTS_REQUEST_ROUTE, 'refresh');

  // Last title sent to each player. A player who never had hardcore hearts never gets a title.
  // A respawn keeps the entry but forces a resend, so a player whose run just ended still gets
  // the "off" title even if the fact arrives after they respawn. A fresh join starts clean.
  const sent = new Map();
  world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
    const previous = sent.get(player.id);
    if (initialSpawn || !previous) {
      sent.delete(player.id);
    } else {
      sent.set(player.id, { token: previous.token, tick: -Infinity, resend: true });
    }
  });
  world.afterEvents.playerLeave.subscribe(({ playerId }) => sent.delete(playerId));

  system.runInterval(() => {
    const now = system.currentTick;
    for (const player of world.getPlayers()) {
      try {
        const token = encodeHeartRow(hearts.rowFor(player.id, vitalsOf(player)));
        const previous = sent.get(player.id);
        if (token === HEARTS_OFF && (!previous || previous.token === HEARTS_OFF)) {
          continue;
        }
        if (previous && !previous.resend && previous.token === token && (token === HEARTS_OFF || now - previous.tick < REFRESH_TICKS)) {
          continue;
        }
        player.onScreenDisplay.setTitle(token, { fadeInDuration: 0, stayDuration: token === HEARTS_OFF ? 2 : TITLE_STAY_TICKS, fadeOutDuration: 0 });
        sent.set(player.id, { token, tick: now });
      } catch (error) {
        log.warn(`Hearts failed for ${player.name}: ${error}`);
      }
    }
  }, CHECK_INTERVAL_TICKS);
}
