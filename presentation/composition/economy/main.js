// Composition root and pack entry point for gumdum_skyblock_economy: the Trading Hall south of the
// lobby, coins, the Exchange counter, plots players buy and build on, and chest shops, in their
// own page of the Gumdum Realm Book (Gumdum, 2026-12-10).
//
// The hall sits in the lobby's slot, which island protection leaves open, so this add-on guards
// it itself, like Expedition Island: nobody changes the frame, and only a plot's owner changes
// their plot. Stable Bedrock has no before-event for placing a block, so placing (and pouring a
// bucket) is guarded as an interaction, with the block in front of the clicked face checked too.
import { world, system, BlockPermutation, BlockVolume, ItemStack, StructureSaveMode } from '@minecraft/server';
import { ActionFormData, ModalFormData, MessageFormData } from '@minecraft/server-ui';

import { ADDON_VERSION } from './version.js';
import { createJsonStore } from '../../../infrastructure/persistence/dynamic-properties/json-store.js';
import {
  createAccountRepository, createHallReturnRepository, createHallStateRepository, createPlotRepository,
} from '../../../infrastructure/persistence/dynamic-properties/economy-repositories.js';
import { createCompanionBus } from '../../../infrastructure/bedrock/script-events/companion-bus.js';
import { createMover } from '../../../infrastructure/bedrock/players/teams-gateways.js';
import { createPlainCarried, createShopChests } from '../../../infrastructure/bedrock/economy/economy-gateways.js';
import { createHallWriter } from '../../../infrastructure/bedrock/economy/hall-writer.js';
import { createFrameKeeper } from '../../../infrastructure/bedrock/economy/frame-keeper.js';
import { createTickingAreaLoader } from '../../../infrastructure/chunk-loading/ticking-area-loader.js';
import { createConsoleLog, createConsoleReporter } from '../../../infrastructure/server/report-line.js';
import { HUD_SEGMENT_ROUTE } from '../../../application/ports/skyblock-companion-contract.js';
import { createEconomy } from '../../../application/use-cases/economy/economy.js';
import { createInstanceBuilder } from '../../../application/use-cases/expeditions/instance-builder.js';
import { HallDecision, decideHallAlteration, isBannedInHall, isFrameBlock, isShopContainer, visitorMayUse } from '../../../domain/economy/hall-rules.js';
import { OVERWORLD, hallZoneAt, isExchangeCounter, isInHall } from '../../../domain/economy/trading-hall.js';
import { shopWithSign } from '../../../domain/economy/chest-shop.js';
import { itemLabel } from '../../forms/challenges-forms.js';
import { createFormRunner } from '../../forms/form-runner.js';
import { createEconomyForms } from '../../forms/economy-forms.js';
import { lookLine, sayEconomy, signText } from '../../forms/economy-text.js';
import { createCompanionModule } from '../../realm-book/companion-module.js';

export const HALL_AREA_NAME = 'skyblock_trading_hall';
const FACE_OFFSETS = Object.freeze({ Up: [0, 1, 0], Down: [0, -1, 0], North: [0, 0, -1], South: [0, 0, 1], East: [1, 0, 0], West: [-1, 0, 0] });
const WARNING_COOLDOWN_TICKS = 60;
const LOOK_TICKS = 5;
const LOOK_REACH = 6;
const LOOK_REFRESH_TICKS = 40;
const RECLAIM_SWEEP_TICKS = 20 * 60 * 60;
const AWAY_DELAY_TICKS = 100;
const SEGMENT_SOURCE = 'economy_shop';
// The lobby's chunks, and how long the builder waits for them after a start (as expeditions does:
// a ticking area asked for while the lobby's loads can keep both from loading).
const SPAWN_CHUNK_PROBES = Object.freeze([[-16, -16], [-16, 0], [0, -16], [0, 0]].map(([x, z]) => Object.freeze({ x, y: 63, z })));
const SPAWN_WAIT_TICKS = 6000;
// scriptevent skyblock_economy:status | skyblock_economy:grant <name>|<coins> | skyblock_economy:reclaim
// (server console only)
const STATUS_ROUTE = 'skyblock_economy:status';
const GRANT_ROUTE = 'skyblock_economy:grant';
const RECLAIM_ROUTE = 'skyblock_economy:reclaim';
const log = createConsoleLog({ prefix: '[Gumdum Skyblock Economy]' });

world.afterEvents.worldLoad.subscribe(() => {
  try {
    start();
    log.info(`Gumdum Skyblock Economy ${ADDON_VERSION} ready.`);
  } catch (error) {
    log.warn(`Startup failed: ${error?.stack ?? error}`);
  }
});

function spawnChunksLoaded(dimension) {
  try {
    return SPAWN_CHUNK_PROBES.every(point => dimension.isChunkLoaded(point));
  } catch {
    return false;
  }
}

const blockKey = ({ x, y, z }) => ({ x: Math.floor(x), y: Math.floor(y), z: Math.floor(z) });

function start() {
  const store = createJsonStore({ world, log });
  const overworld = world.getDimension(OVERWORLD);
  const bus = createCompanionBus({ system, log });
  const mover = createMover({ world, log });
  const say = sayEconomy;
  const online = playerId => world.getPlayers().find(player => player.id === playerId && player.isValid !== false) ?? null;
  const carried = createPlainCarried({ world, ItemStack, log });
  const shopChests = createShopChests({ world, dimension: overworld, log });
  const frames = createFrameKeeper({ world, dimension: overworld, system, StructureSaveMode, log });

  let economy = null;
  const writer = createHallWriter({
    dimension: overworld,
    BlockVolume,
    BlockPermutation,
    log,
    onDrain: (index, counts) => {
      const { lost } = economy.drained(index, counts);
      const lostKinds = Object.keys(lost);
      log.info(`Plot ${index + 1}: chest items counted into its old owner's Shop Till${lostKinds.length ? `; no room for ${lostKinds.join(', ')}` : ''}.`);
    },
  });
  const builder = createInstanceBuilder({
    areaLoader: createTickingAreaLoader({ dimension: overworld, log, name: HALL_AREA_NAME }),
    blockWriter: writer,
    ticker: { tick: () => system.currentTick },
    log,
  });
  economy = createEconomy({
    accounts: createAccountRepository(store, log),
    plots: createPlotRepository(store, log),
    returnPoints: createHallReturnRepository(store, log),
    hallState: createHallStateRepository(store),
    carried,
    shopChests,
    builder,
    time: { now: () => Date.now() },
    reporter: createConsoleReporter(),
  });

  function attempt(player, action) {
    try {
      return action() ?? true;
    } catch (error) {
      player.sendMessage(say(`§c${error.message}`));
      return null;
    }
  }
  const where = player => ({ playerId: player.id, position: player.location, dimensionId: player.dimension.id, onGround: player.isOnGround === true });

  function refreshSign(shop) {
    if (!shop?.signAt) {
      return;
    }
    const stock = shopChests.stock(shop.at, shop.item);
    shopChests.writeSign(shop.signAt, signText(shop, Math.floor(stock / shop.bundle)));
  }

  const controls = {
    travel(player) {
      const arrival = attempt(player, () => economy.travel(where(player)));
      if (arrival && mover.move(player, arrival, { dimension: overworld })) {
        player.sendMessage(say('§fWelcome to the Trading Hall. §7The Exchange is the counter on the plaza; plots are down the streets. Return from the Realm Book.'));
      }
    },
    returnBack(player) {
      const back = attempt(player, () => economy.returnBack(where(player)));
      if (back) {
        mover.move(player, back.location, { dimension: world.getDimension(back.dimensionId) });
      }
    },
    chestKinds: at => shopChests.kinds(at),
    plainKinds: playerId => carried.plainKinds(playerId),
    plainCount: (playerId, item) => carried.counts(playerId, [item])[item] ?? 0,
    signNear: at => shopChests.signNear(at),
    refreshSign,
    clearSign: shop => shop?.signAt && shopChests.writeSign(shop.signAt, ''),
    online,
  };

  const module = createCompanionModule({
    system,
    log,
    descriptor: {
      id: 'skyblock_economy',
      module_id: 'gumdum:skyblock_economy',
      addon_id: 'gumdum.skyblock_economy',
      title: 'Skyblock Trading Hall',
      buttonLabel: 'Trading Hall',
      version: ADDON_VERSION,
      availability: 'loaded',
      summary: 'Coins, the Exchange, plots, and shops',
      icon: 'textures/items/emerald',
      route: { scriptEventId: 'gumdum_skyblock:economy_open', message: 'open' },
    },
  });
  const forms = createEconomyForms({
    ui: { ActionFormData, ModalFormData, MessageFormData },
    forms: createFormRunner({ system, log }),
    system,
    world,
    economy,
    module,
    controls,
  });

  function logStatus() {
    const view = economy.status();
    log.info(`status: hall ${view.built ? 'built' : 'not built yet'}; ${view.accounts} accounts holding ${view.coins} coins; ${view.plots.length} plots owned, ${view.clearing.length} clearing, ${view.free} free`);
    for (const plot of view.plots) {
      log.info(`status: plot ${plot.index + 1} ${plot.owner}, ${plot.shops} shops`);
    }
  }

  system.afterEvents.scriptEventReceive.subscribe(event => {
    if (module.isDiscovery(event)) {
      module.announce();
      return;
    }
    if ([STATUS_ROUTE, GRANT_ROUTE, RECLAIM_ROUTE].includes(event.id)) {
      // Operator tools: only from the server console.
      if (event.sourceType !== 'Server') {
        return;
      }
      system.run(() => {
        try {
          if (event.id === STATUS_ROUTE) {
            logStatus();
          } else if (event.id === GRANT_ROUTE) {
            const [name, amount] = String(event.message ?? '').split('|');
            const account = economy.grant({ name, amount });
            log.info(`${account.name} now has ${account.coins} coins.`);
          } else {
            log.info(`Reclaimed plots: ${economy.reclaimDue().map(index => index + 1).join(', ') || 'none due'}.`);
          }
        } catch (error) {
          log.warn(`${event.id}: ${error.message}`);
        }
      });
      return;
    }
    const player = module.openRequestFrom(event);
    if (player) {
      system.run(() => forms.open(player));
    }
  });
  module.start();

  // ---- The hall's guards -----------------------------------------------------------------------
  // Before-events are read-only: everything here reads the in-memory plot cache.
  const lastWarning = new Map();
  function warn(player, text) {
    const now = system.currentTick;
    if (now - (lastWarning.get(player.id) ?? -WARNING_COOLDOWN_TICKS) >= WARNING_COOLDOWN_TICKS) {
      lastWarning.set(player.id, now);
      system.run(() => player.sendMessage(say(text)));
    }
  }
  const deniedText = (position, dimensionId) => {
    const zone = hallZoneAt(position, dimensionId);
    if (zone?.kind === 'plot') {
      const owner = economy.shopAt(position, dimensionId)?.plot.ownerName;
      return owner ? `§7This is §f${owner}§7's plot.` : '§7Buy this plot to build on it.';
    }
    return '§7The Trading Hall itself can\'t be built on.';
  };
  const decide = (player, position, dimensionId) => decideHallAlteration({ actorId: player.id, position, dimensionId, plotOwnerOf: economy.plotOwnerOf });
  const exempt = player => {
    try {
      const mode = String(player.getGameMode?.() ?? '');
      return mode === 'Creative' || mode === 'creative';
    } catch {
      return false;
    }
  };

  world.beforeEvents.playerBreakBlock.subscribe(event => {
    const { player, block } = event;
    if (!player || !block?.location || exempt(player)) {
      return;
    }
    const dimensionId = block.dimension?.id;
    if (decide(player, block.location, dimensionId) === HallDecision.DENIED) {
      event.cancel = true;
      warn(player, deniedText(block.location, dimensionId));
    }
  });

  world.beforeEvents.playerInteractWithBlock.subscribe(event => {
    const { player, block, itemStack } = event;
    if (!player || !block?.location) {
      return;
    }
    const dimensionId = block.dimension?.id;
    const at = blockKey(block.location);
    const offset = FACE_OFFSETS[event.blockFace];
    const target = offset ? { x: at.x + offset[0], y: at.y + offset[1], z: at.z + offset[2] } : null;
    if (!isInHall(at, dimensionId) && !(target && isInHall(target, dimensionId))) {
      return;
    }
    const first = event.isFirstEvent !== false;
    if (itemStack && isBannedInHall(itemStack.typeId)) {
      event.cancel = true;
      warn(player, '§7No fire, lava, explosives, pistons, or dispensers in the Trading Hall.');
      return;
    }
    if (exempt(player)) {
      return;
    }
    if (isExchangeCounter(at, dimensionId)) {
      event.cancel = true;
      if (first) {
        system.run(() => forms.exchange(player));
      }
      return;
    }
    const zone = hallZoneAt(at, dimensionId);
    const owns = zone?.kind === 'plot' && economy.plotOwnerOf(zone.index) === player.id;
    const typeId = block.typeId;
    if (owns) {
      if (zone.buildable && isShopContainer(typeId) && player.isSneaking && !itemStack) {
        event.cancel = true;
        if (first) {
          system.run(() => forms.setUpShop(player, at));
        }
        return;
      }
    } else if (zone?.kind === 'plot' && zone.buildable) {
      const found = economy.shopAt(at, dimensionId);
      const shop = found ? (isShopContainer(typeId) ? found.shop : shopWithSign(found.plot, at)) : null;
      if (shop) {
        event.cancel = true;
        if (first) {
          system.run(() => forms.buyFromShop(player, shop.at));
        }
        return;
      }
      if (visitorMayUse(typeId)) {
        return; // a door, gate, or button opens even with something in hand
      }
      event.cancel = true;
      warn(player, deniedText(at, dimensionId));
      return;
    } else if (/sign/.test(typeId ?? '')) {
      event.cancel = true; // the hall's own signs
      return;
    }
    // Placing a block or pouring a bucket lands in front of the clicked face.
    if (itemStack && target && isInHall(target, dimensionId) && decide(player, target, dimensionId) === HallDecision.DENIED) {
      event.cancel = true;
      warn(player, deniedText(target, dimensionId));
    }
  });

  // Armour stands, minecarts, and the like on a plot are its owner's.
  world.beforeEvents.playerInteractWithEntity.subscribe(event => {
    const { player, target } = event;
    if (!player || !target?.location || target.typeId === 'minecraft:player' || exempt(player)) {
      return;
    }
    const dimensionId = target.dimension?.id;
    const zone = hallZoneAt(target.location, dimensionId);
    if (zone?.kind === 'plot' && economy.plotOwnerOf(zone.index) !== player.id) {
      event.cancel = true;
      warn(player, deniedText(target.location, dimensionId));
    }
  });

  // Explosions spare the whole hall.
  world.beforeEvents.explosion?.subscribe(event => {
    try {
      const dimensionId = event.dimension?.id;
      if (dimensionId !== OVERWORLD) {
        return;
      }
      const blocks = event.getImpactedBlocks();
      const kept = blocks.filter(block => !isInHall(block.location, dimensionId));
      if (kept.length !== blocks.length) {
        event.setImpactedBlocks(kept);
      }
    } catch (error) {
      log.warn(`Could not check an explosion: ${error}`);
    }
  });

  // ---- Shop upkeep: broken chests, frames, signs --------------------------------------------------
  const ownedPlotOwner = (location, dimensionId) => {
    const zone = hallZoneAt(location, dimensionId);
    return zone?.kind === 'plot' ? economy.plotOwnerOf(zone.index) : '';
  };

  world.afterEvents.playerBreakBlock.subscribe(({ block, brokenBlockPermutation }) => {
    try {
      const dimensionId = block?.dimension?.id;
      const typeId = brokenBlockPermutation?.type?.id;
      if (!block?.location || !isInHall(block.location, dimensionId)) {
        return;
      }
      if (isShopContainer(typeId)) {
        const shop = economy.chestGone({ at: blockKey(block.location), dimensionId });
        if (shop) {
          controls.clearSign(shop);
        }
      } else if (isFrameBlock(typeId)) {
        frames.forget(blockKey(block.location));
      }
    } catch (error) {
      log.warn(`Could not tidy a broken block: ${error}`);
    }
  });

  world.afterEvents.playerPlaceBlock?.subscribe(({ player, block }) => {
    try {
      if (block?.location && isFrameBlock(block.typeId) && ownedPlotOwner(block.location, block.dimension?.id) === player?.id) {
        frames.remember(blockKey(block.location));
      }
    } catch (error) {
      log.warn(`Could not note a placed frame: ${error}`);
    }
  });

  // The owner changed what a frame shows: remember it.
  world.afterEvents.playerInteractWithBlock.subscribe(({ player, block }) => {
    try {
      if (block?.location && isFrameBlock(block.typeId) && ownedPlotOwner(block.location, block.dimension?.id) === player?.id) {
        frames.remember(blockKey(block.location));
      }
    } catch (error) {
      log.warn(`Could not note a frame: ${error}`);
    }
  });

  // Anyone else knocking an item out of a frame on an owned plot: it goes back.
  world.afterEvents.entityHitBlock?.subscribe(({ damagingEntity, hitBlock }) => {
    try {
      if (!hitBlock?.location || !isFrameBlock(hitBlock.typeId)) {
        return;
      }
      const owner = ownedPlotOwner(hitBlock.location, hitBlock.dimension?.id);
      if (owner && damagingEntity?.id !== owner) {
        frames.restore(blockKey(hitBlock.location));
      }
    } catch (error) {
      log.warn(`Could not guard a frame: ${error}`);
    }
  });
  world.afterEvents.projectileHitBlock?.subscribe(event => {
    try {
      const hit = event.getBlockHit?.()?.block;
      if (hit?.location && isFrameBlock(hit.typeId) && ownedPlotOwner(hit.location, hit.dimension?.id)) {
        frames.restore(blockKey(hit.location));
      }
    } catch (error) {
      log.warn(`Could not guard a frame from a projectile: ${error}`);
    }
  });

  // ---- Joining and leaving ---------------------------------------------------------------------
  function welcome(player) {
    const { awayEntries } = economy.seen({ playerId: player.id, name: player.name });
    if (awayEntries.length) {
      system.runTimeout(() => {
        if (!player.isValid) {
          return;
        }
        player.sendMessage(say('§aWhile you were away your shops sold:'));
        for (const entry of awayEntries) {
          player.sendMessage(say(`§f${entry.buyer || 'Someone'}§7 bought §f${entry.count} ${itemLabel(entry.item)}§7 for §e${entry.paid}`));
        }
        player.sendMessage(say('§7Coins are in your wallet; items wait in your Shop Till (Realm Book → Trading Hall).'));
      }, AWAY_DELAY_TICKS);
    }
  }
  world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
    if (initialSpawn) {
      try {
        welcome(player);
      } catch (error) {
        log.warn(`Could not greet ${player.name}: ${error}`);
      }
    }
  });
  world.afterEvents.playerLeave.subscribe(({ playerId, playerName }) => {
    lastWarning.delete(playerId);
    looking.delete(playerId);
    try {
      economy.left({ playerId, name: playerName });
    } catch (error) {
      log.warn(`Could not note ${playerName} leaving: ${error}`);
    }
  });
  for (const player of world.getPlayers()) {
    try {
      economy.seen({ playerId: player.id, name: player.name });
    } catch (error) {
      log.warn(`Could not note ${player.name}: ${error}`);
    }
  }

  // ---- The price line on screen while looking at a shop ----------------------------------------
  const looking = new Map(); // playerId -> { text, at }
  system.runInterval(() => {
    for (const player of world.getPlayers()) {
      try {
        const shown = looking.get(player.id);
        if (!isInHall(player.location, player.dimension.id)) {
          if (shown) {
            bus.publish(HUD_SEGMENT_ROUTE, { playerId: player.id, source: SEGMENT_SOURCE, text: '' });
            looking.delete(player.id);
          }
          continue;
        }
        const block = player.getBlockFromViewDirection?.({ maxDistance: LOOK_REACH })?.block;
        const view = block && isShopContainer(block.typeId) ? economy.shopView({ at: blockKey(block.location), dimensionId: player.dimension.id }) : null;
        const text = view ? lookLine(view.shop, view.bundles) : '';
        const now = system.currentTick;
        if (text !== (shown?.text ?? '') || (text && now - shown.at >= LOOK_REFRESH_TICKS)) {
          bus.publish(HUD_SEGMENT_ROUTE, { playerId: player.id, source: SEGMENT_SOURCE, text });
          if (text) {
            looking.set(player.id, { text, at: now });
          } else {
            looking.delete(player.id);
          }
        }
      } catch {
        // A player mid-teleport or leaving: try again next time.
      }
    }
  }, LOOK_TICKS);

  // ---- Building the hall and clearing idle plots -----------------------------------------------
  economy.resume();
  const sweep = () => {
    try {
      const reclaimed = economy.reclaimDue();
      if (reclaimed.length) {
        log.info(`Plots back on sale after 30 days away: ${reclaimed.map(index => index + 1).join(', ')}.`);
      }
    } catch (error) {
      log.warn(`Reclaim sweep failed: ${error}`);
    }
  };
  sweep();
  system.runInterval(sweep, RECLAIM_SWEEP_TICKS);

  let spawnLoaded = false;
  let waitedTicks = 0;
  system.runInterval(() => {
    if (!spawnLoaded) {
      waitedTicks += 1;
      spawnLoaded = waitedTicks >= SPAWN_WAIT_TICKS || spawnChunksLoaded(overworld);
      if (!spawnLoaded) {
        return;
      }
      log.info(`Trading Hall building starts ${(waitedTicks / 20).toFixed(1)} seconds after start, the lobby loaded.`);
    }
    try {
      builder.tick();
    } catch (error) {
      log.warn(`Trading Hall builder: ${error}`);
    }
  }, 1);
}
