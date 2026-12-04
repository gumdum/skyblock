// Bedrock events -> use cases. Handlers stay thin: they translate the event and defer the work.
import { isProtectedLobbyBlock } from '../../domain/protection/lobby.js';
import { SKYBLOCK_OPEN_ROUTE } from '../../application/ports/gumdum-shell-contract.js';
import { say } from '../messages/texts.js';

export function registerEvents({ world, system, runtime }) {
  const { book, registry, forms, arrival, deaths, operator, log } = runtime;

  world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
    system.runTimeout(() => {
      if (!player.isValid) {
        return;
      }
      book.ensure(player);
      arrival.handle(player, { initialSpawn });
    }, initialSpawn ? 40 : 5);
  });

  world.afterEvents.entityDie.subscribe(({ deadEntity, damageSource }) => {
    if (deadEntity?.typeId !== 'minecraft:player') {
      return;
    }
    system.run(() => deaths.handle(deadEntity, damageSource));
  }, { entityTypes: ['minecraft:player'] });

  world.afterEvents.playerLeave.subscribe(({ playerId }) => runtime.forget(playerId));

  world.afterEvents.itemUse.subscribe(({ itemStack, source }) => {
    if (book.isRealmBook(itemStack) && source?.typeId === 'minecraft:player') {
      system.run(() => forms.openBook(source));
    }
  });

  world.afterEvents.entitySpawn.subscribe(({ entity }) => {
    if (entity?.typeId === 'minecraft:item') {
      system.run(() => book.removeIfDropped(entity));
    }
  });

  world.beforeEvents.playerBreakBlock.subscribe(event => {
    if (event.block?.dimension?.id === 'minecraft:overworld' && isProtectedLobbyBlock(event.block.location)) {
      event.cancel = true;
      system.run(() => event.player?.sendMessage(say('§7The lobby pad is protected so nobody falls into the void.')));
    }
  });

  system.afterEvents.scriptEventReceive.subscribe(event => {
    if (registry.accept(event)) {
      return;
    }
    if (registry.isDiscovery(event)) {
      registry.announce();
      return;
    }
    if (event.id === SKYBLOCK_OPEN_ROUTE && event.sourceEntity?.typeId === 'minecraft:player') {
      system.run(() => forms.openSkyblock(event.sourceEntity));
      return;
    }
    if (event.id.startsWith('skyblock:')) {
      // Operator tools: only from the server console, never from players or command blocks.
      if (event.sourceType !== 'Server') {
        log.warn(`Ignored ${event.id} from ${event.sourceType}`);
        return;
      }
      system.run(() => operator.handle(event.id, String(event.message ?? '').trim()));
    }
  });
}
