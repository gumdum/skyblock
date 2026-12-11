// Composition root and pack entry point for gumdum_skyblock_lumberjack: chop one log of a tree with
// an axe and the whole tree comes down. Crouch to chop just one log. The axe wears as if every log
// were chopped by hand.
//
// It listens after a chop, so island protection (and the expeditions' and Trading Hall's guards)
// have already refused a chop that was not allowed; the domain keeps the felling inside the
// chopped log's own claim square.
import { world, system } from '@minecraft/server';
import { ActionFormData } from '@minecraft/server-ui';

import { ADDON_VERSION } from './version.js';
import { createConsoleLog } from '../../../infrastructure/server/report-line.js';
import { createAxes, createForest, createWoodcutter } from '../../../infrastructure/bedrock/world/lumberjack-gateways.js';
import { createLumberjack, FellOutcome } from '../../../application/use-cases/lumberjack/fell-tree.js';
import { isTreeLog } from '../../../domain/lumberjack/wood-kinds.js';
import { createFormRunner } from '../../forms/form-runner.js';
import { createLumberjackForms, sayLumberjack } from '../../forms/lumberjack-forms.js';
import { createCompanionModule } from '../../realm-book/companion-module.js';

// scriptevent skyblock_lumberjack:status (server console only)
const STATUS_ROUTE = 'skyblock_lumberjack:status';
const WARNING_COOLDOWN_TICKS = 200;
const log = createConsoleLog({ prefix: '[Gumdum Skyblock Lumberjack]' });

world.afterEvents.worldLoad.subscribe(() => {
  try {
    start();
    log.info(`Gumdum Skyblock Lumberjack ${ADDON_VERSION} ready.`);
  } catch (error) {
    log.warn(`Startup failed: ${error?.stack ?? error}`);
  }
});

function start() {
  const lumberjack = createLumberjack({
    forest: createForest({ world }),
    woodcutter: createWoodcutter({ world, log }),
    axes: createAxes({ world, log }),
    random: { next: () => Math.random() },
  });
  const module = createCompanionModule({
    system,
    log,
    descriptor: {
      id: 'skyblock_lumberjack',
      module_id: 'gumdum:skyblock_lumberjack',
      addon_id: 'gumdum.skyblock_lumberjack',
      title: 'Skyblock Lumberjack',
      buttonLabel: 'Lumberjack',
      version: ADDON_VERSION,
      availability: 'loaded',
      summary: 'One chop fells the whole tree',
      icon: 'textures/items/iron_axe',
      route: { scriptEventId: 'gumdum_skyblock:lumberjack_open', message: 'open' },
    },
  });
  const forms = createLumberjackForms({ ui: { ActionFormData }, forms: createFormRunner({ system, log }), module });

  system.afterEvents.scriptEventReceive.subscribe(event => {
    if (module.isDiscovery(event)) {
      module.announce();
      return;
    }
    if (event.id === STATUS_ROUTE) {
      if (event.sourceType === 'Server') {
        const counts = lumberjack.describe();
        log.info(`status: since start ${counts.chops} axe chops on tree logs, ${counts.trees} trees felled (${counts.worn} cut short by a worn axe), ${counts.logs} extra logs`);
      }
      return;
    }
    const player = module.openRequestFrom(event);
    if (player) {
      system.run(() => forms.open(player));
    }
  });
  module.start();

  const lastWarning = new Map();
  world.afterEvents.playerBreakBlock.subscribe(event => {
    try {
      const brokenTypeId = event.brokenBlockPermutation?.type?.id;
      const { player, block } = event;
      const dimension = event.dimension ?? block?.dimension;
      if (!player || !block?.location || !dimension || !isTreeLog(brokenTypeId)) {
        return;
      }
      const result = lumberjack.chopped({
        playerId: player.id,
        dimensionId: dimension.id,
        position: block.location,
        brokenTypeId,
        toolTypeId: event.itemStackBeforeBreak?.typeId,
        sneaking: Boolean(player.isSneaking),
      });
      const now = system.currentTick;
      if (result.outcome === FellOutcome.WORN && now - (lastWarning.get(player.id) ?? -WARNING_COOLDOWN_TICKS) >= WARNING_COOLDOWN_TICKS) {
        lastWarning.set(player.id, now);
        player.sendMessage(sayLumberjack('§7Your axe is nearly worn out, so only part of the tree came down.'));
      }
    } catch (error) {
      log.warn(`Could not fell a tree: ${error}`);
    }
  });
  world.afterEvents.playerLeave.subscribe(({ playerId }) => lastWarning.delete(playerId));
}
