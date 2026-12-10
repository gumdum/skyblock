// Bedrock events -> use cases. Handlers stay thin: they translate the event and defer the work.
import { isProtectedLobbyBlock } from '../../domain/protection/lobby.js';
import { SKYBLOCK_OPEN_ROUTE } from '../../application/ports/gumdum-shell-contract.js';
import { BOOK_OPEN_ROUTE, FACTS_REQUEST_ROUTE, GO_HOME_ROUTE, HUD_SEGMENT_ROUTE, isFromScript, parseHudSegment } from '../../application/ports/skyblock-companion-contract.js';
import { say } from '../messages/texts.js';

export function registerEvents({ world, system, runtime }) {
  const { book, registry, forms, arrival, deaths, operator, log } = runtime;

  world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
    if (!initialSpawn) {
      // A respawn on a home pad that has been built over or has lava beside it is moved at once.
      system.run(() => player.isValid && runtime.rescueRespawn(player));
    }
    system.runTimeout(() => {
      if (!player.isValid) {
        return;
      }
      runtime.ensureBook(player);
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

  world.afterEvents.entitySpawn.subscribe(({ entity, cause }) => {
    if (entity?.typeId === 'minecraft:item') {
      system.run(() => book.removeIfDropped(entity));
      return;
    }
    // A tadpole that grows up becomes a new frog ("Transformed"); give it its island's colour.
    if (entity?.typeId === 'minecraft:frog' && cause === 'Transformed') {
      system.run(() => colourGrownFrog(entity));
    }
  });

  function colourGrownFrog(frog) {
    try {
      if (!frog.isValid) {
        return;
      }
      const event = runtime.frogClimate.eventForGrownFrog(frog.location, frog.dimension.id);
      if (event) {
        frog.triggerEvent(event);
      }
    } catch (error) {
      log.warn(`Could not colour a grown frog: ${error}`);
    }
  }

  // Remember where players build so clearing a retired slot later covers it.
  world.afterEvents.playerPlaceBlock.subscribe(({ block }) => {
    try {
      runtime.touches.record({ position: block.location, dimensionId: block.dimension.id });
    } catch (error) {
      log.warn(`Could not record a placed block: ${error}`);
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
    if (event.id === BOOK_OPEN_ROUTE && event.sourceEntity?.typeId === 'minecraft:player') {
      system.run(() => forms.openBook(event.sourceEntity));
      return;
    }
    // Visit Islands' My Island button. Only the player themself can ask, and main's own rule
    // decides, exactly as /skyblock:home, which any player may already run.
    if (event.id === GO_HOME_ROUTE && event.sourceEntity?.typeId === 'minecraft:player') {
      system.run(() => runtime.goHome(event.sourceEntity));
      return;
    }
    if (event.id === HUD_SEGMENT_ROUTE) {
      const segment = isFromScript(event) ? parseHudSegment(event.message) : null;
      if (segment) {
        runtime.hudSegments.accept(segment, system.currentTick);
      }
      return;
    }
    if (event.id === FACTS_REQUEST_ROUTE) {
      if (isFromScript(event)) {
        system.run(() => runtime.publishAllFacts());
      }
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
