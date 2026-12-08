// Composition root and pack entry point for gumdum_skyblock_chat: hands players' chat lines to
// the Skyblock Herald, which posts them in the Discord chat channel. Discord lines reach the game
// through the herald and the server console, not through this add-on.
//
// The chat event exists only in the beta script module, so this add-on needs the world's
// Beta APIs experiment. Without it the add-on says so in the server log and does nothing.
import { world } from '@minecraft/server';

import { ADDON_VERSION } from './version.js';
import { createConsoleLog, createConsoleReporter } from '../../../infrastructure/server/report-line.js';
import { createChatRelay } from '../../../application/use-cases/chat/chat-relay.js';
import { registerChatEvents } from '../../events/chat-events.js';

const log = createConsoleLog({ prefix: '[Gumdum Skyblock Chat]' });

world.afterEvents.worldLoad.subscribe(() => {
  try {
    const relay = createChatRelay({ reporter: createConsoleReporter(), time: { now: () => Date.now() } });
    if (registerChatEvents({ world, relay })) {
      log.info(`Gumdum Skyblock Chat ${ADDON_VERSION} ready.`);
    } else {
      log.warn('The chat event is missing (Beta APIs off?); chat is not relayed to Discord.');
    }
  } catch (error) {
    log.warn(`Startup failed: ${error?.stack ?? error}`);
  }
});
