// Economy use cases: coins, the Exchange counter, Trading Hall plots and their chest shops, the
// Shop Till, sending coins, travelling to the hall and back, building the hall's frame, and
// clearing plots whose owners have been away for 30 days.
//
// Every purchase runs in one tick in the same order as a generator upgrade: count what is there,
// let the domain decide, take the payment, hand over the goods, then save.
import {
  addAllToTill, addToTill, collectTill, credit, debit, emptyAccount, noteAwaySale, returnToTill, seenAt, takeAwayLog, transfer,
} from '../../../domain/economy/wallet.js';
import { EXCHANGE_BUYS, EXCHANGE_SELLS, buyFromExchange, sellToExchange } from '../../../domain/economy/exchange-catalog.js';
import {
  PLOT_PRICE, PlotState, buyPlot as buyPlotRule, finishReclaim, freePlot, isOwned, isReclaimable, markDrained, plotOf, renameOwner,
  startReclaim, withShops,
} from '../../../domain/economy/plots.js';
import { bundlesLeft, findShop, isBarter, purchase, removeShop as removeShopRule, setUpShop as setUpShopRule } from '../../../domain/economy/chest-shop.js';
import {
  HALL_ARRIVAL, PLOT_COUNT, buildHallBlueprint, hallSignature, hallZoneAt, isInHall, plotBounds, plotClearingSteps, plotJobBounds,
  plotSignStep, plotUnderFoot,
} from '../../../domain/economy/trading-hall.js';
import { checkMayTrip, normalizeReturnPoint } from '../../../domain/expeditions/expedition-trips.js';
import { instanceIndexAt } from '../../../domain/expeditions/instance-pool.js';
import { DomainError } from '../../../domain/shared/errors/domain-error.js';
import { requireEconomyPorts } from '../../ports/economy-ports.js';
import { JobKind } from '../expeditions/instance-builder.js';

export function createEconomy(ports, { price = PLOT_PRICE } = {}) {
  requireEconomyPorts(ports);
  const { accounts, plots, returnPoints, hallState, carried, shopChests, builder, time, reporter } = ports;

  const accountOf = (playerId, name = '') => accounts.get(playerId) ?? emptyAccount(playerId, name);
  const plotAtIndex = index => plots.get(index) ?? freePlot(index);
  const allPlots = () => plots.all();

  // ---- Building ----------------------------------------------------------------------------
  function queueSigns(indexes, key = 'signs') {
    const steps = indexes.map(index => plotSignStep(index, plots.get(index), price));
    builder.enqueue({ key, kind: JobKind.BUILD, tiles: [{ bounds: buildHallBlueprint().hallBounds, steps }] });
  }

  function queueSign(index) {
    builder.enqueue({ key: `sign:${index}`, kind: JobKind.BUILD, tiles: [{ bounds: plotJobBounds(index), steps: [plotSignStep(index, plots.get(index), price)] }] });
  }

  function queueClearing(plot) {
    builder.enqueue({
      key: `clear:${plot.index}`,
      kind: JobKind.CLEAR,
      tiles: [{ bounds: plotJobBounds(plot.index), steps: [...plotClearingSteps(plot.index), plotSignStep(plot.index, null, price)] }],
      onDone: () => {
        const current = plots.get(plot.index);
        if (current?.state === PlotState.CLEARING) {
          plots.save(finishReclaim(current));
          reporter.report({ event: 'plot_freed', plot: plot.index + 1 });
        }
      },
      onFailed: () => {}, // stays CLEARING; the next sweep or start queues it again
    });
  }

  // At startup: build the frame if it changed (then every plot's sign), and finish clearings a
  // restart interrupted.
  function resume() {
    const signature = hallSignature();
    const everyPlot = Array.from({ length: PLOT_COUNT }, (_, index) => index);
    if (hallState.get() !== signature) {
      const hall = buildHallBlueprint();
      builder.enqueue({
        key: 'hall',
        kind: JobKind.ISLAND,
        tiles: hall.tiles,
        onDone: () => {
          hallState.save(signature);
          queueSigns(everyPlot);
        },
      });
    }
    for (const plot of allPlots()) {
      if (plot.state === PlotState.CLEARING) {
        queueClearing(plot);
      }
    }
  }

  // Plots whose owners have been away 30 days start clearing. Returns their indexes.
  function reclaimDue() {
    const now = time.now();
    const due = allPlots().filter(plot => isReclaimable(plot, accounts.get(plot.ownerId)?.lastSeen ?? 0, now));
    for (const plot of due) {
      const clearing = startReclaim(plot);
      plots.save(clearing);
      queueClearing(clearing);
      reporter.report({ event: 'plot_reclaimed', plot: plot.index + 1, owner: plot.ownerName });
    }
    return due.map(plot => plot.index);
  }

  // The plain items counted in a clearing plot's chests go to its old owner's till, once.
  function drained(index, counts) {
    const plot = plots.get(index);
    if (!plot || plot.state !== PlotState.CLEARING || plot.drained) {
      return { kept: {}, lost: {} };
    }
    const { account, kept, lost } = addAllToTill(accountOf(plot.ownerId, plot.ownerName), counts);
    accounts.save(account);
    plots.save(markDrained(plot));
    return { kept, lost };
  }

  // ---- Players -----------------------------------------------------------------------------
  // A player joined (or is still here): returns what sold while they were away, emptied.
  function seen({ playerId, name }) {
    const stored = accountOf(playerId, name);
    const { account, entries } = takeAwayLog(seenAt(stored, { name, now: time.now() }));
    accounts.save(account);
    const plot = plotOf(allPlots(), playerId);
    const renamed = renameOwner(plot, name);
    if (plot && renamed !== plot) {
      plots.save(renamed);
      queueSign(plot.index);
    }
    return { account, awayEntries: entries };
  }

  function left({ playerId, name }) {
    const stored = accounts.get(playerId);
    if (stored) {
      accounts.save(seenAt(stored, { name, now: time.now() }));
    }
  }

  function overview(playerId) {
    const account = accountOf(playerId);
    const plot = plotOf(allPlots(), playerId);
    return { account, plot, hasReturn: Boolean(returnPoints.get(playerId)?.location), plotPrice: price };
  }

  // ---- Travel ------------------------------------------------------------------------------
  function travel({ playerId, position, dimensionId, onGround }) {
    if (isInHall(position, dimensionId)) {
      throw new DomainError('already_here', 'You are already at the Trading Hall.');
    }
    if (instanceIndexAt(position, dimensionId) !== null) {
      throw new DomainError('inside', 'Leave your expedition first.');
    }
    checkMayTrip({ onGround });
    returnPoints.save(normalizeReturnPoint({ playerId, location: position, dimensionId }));
    return HALL_ARRIVAL;
  }

  function returnBack({ playerId, position, dimensionId, onGround }) {
    const point = returnPoints.get(playerId);
    if (!point?.location) {
      throw new DomainError('no_return', 'There is nowhere to return to. Walk back over the bridge to the lobby.');
    }
    if (!isInHall(position, dimensionId)) {
      throw new DomainError('not_here', 'Return works from the Trading Hall.');
    }
    checkMayTrip({ onGround });
    returnPoints.save(normalizeReturnPoint({ playerId }));
    return { location: point.location, dimensionId: point.dimensionId };
  }

  // ---- The Exchange ------------------------------------------------------------------------
  function exchangeOffers(playerId) {
    const account = accountOf(playerId);
    const have = carried.counts(playerId, EXCHANGE_BUYS.map(line => line.item));
    return {
      coins: account.coins,
      sell: EXCHANGE_BUYS.map(line => ({ line, have: have[line.item] ?? 0, bundles: Math.floor((have[line.item] ?? 0) / line.bundle) })),
      buy: EXCHANGE_SELLS.map(line => ({ line, affordable: Math.floor(account.coins / line.coins) })),
    };
  }

  function sellAtExchange({ playerId, name, item, bundles }) {
    const have = carried.counts(playerId, [item])[item] ?? 0;
    const deal = sellToExchange(item, bundles, have);
    carried.take(playerId, [deal.take]);
    const account = credit(accountOf(playerId, name), deal.coins);
    accounts.save(account);
    reporter.report({ event: 'exchange_sell', name, item, count: deal.take.count, coins: deal.coins });
    return { ...deal, account };
  }

  function buyAtExchange({ playerId, name, item, bundles }) {
    const deal = buyFromExchange(item, bundles);
    const account = debit(accountOf(playerId, name), deal.coins);
    accounts.save(account);
    carried.give(playerId, [deal.give]);
    reporter.report({ event: 'exchange_buy', name, item, count: deal.give.count, coins: deal.coins });
    return { ...deal, account };
  }

  // ---- Plots -------------------------------------------------------------------------------
  // The plot under a player's feet: { index, plot, mine, price } or null.
  function plotHere({ playerId, position, dimensionId }) {
    const index = plotUnderFoot(position, dimensionId);
    if (index === null) {
      return null;
    }
    const plot = plotAtIndex(index);
    return { index, plot, mine: plot.ownerId === playerId && isOwned(plot), price };
  }

  function buyPlot({ playerId, name, position, dimensionId }) {
    const index = plotUnderFoot(position, dimensionId);
    if (index === null) {
      throw new DomainError('no_plot', 'Stand on a plot to buy it.');
    }
    const result = buyPlotRule({ plots: allPlots(), index, plot: plots.get(index), account: accountOf(playerId, name), buyer: { id: playerId, name }, now: time.now(), price });
    accounts.save(result.account);
    plots.save(result.plot);
    queueSign(index);
    reporter.report({ event: 'plot_bought', name, plot: index + 1, coins: price });
    return result;
  }

  // The owner of the plot under a position, or '' (for the hall's guards, every block event).
  function plotOwnerOf(index) {
    const plot = plots.get(index);
    return isOwned(plot) ? plot.ownerId : '';
  }

  // ---- Chest shops -------------------------------------------------------------------------
  // { plot, shop } for a block in the hall, or null when it is not on an owned plot.
  function shopAt(at, dimensionId) {
    const zone = hallZoneAt(at, dimensionId);
    if (zone?.kind !== 'plot') {
      return null;
    }
    const plot = plots.get(zone.index);
    return isOwned(plot) ? { plot, shop: findShop(plot, at) } : null;
  }

  function shopView({ at, dimensionId }) {
    const found = shopAt(at, dimensionId);
    if (!found?.shop) {
      return null;
    }
    const stock = shopChests.stock(found.shop.at, found.shop.item);
    return { ...found, stock, bundles: bundlesLeft(found.shop, stock) };
  }

  function setUpShop({ playerId, at, dimensionId, item, bundle, price: askFor, signAt = null }) {
    const zone = hallZoneAt(at, dimensionId);
    const plot = zone?.kind === 'plot' ? plots.get(zone.index) : null;
    const shops = setUpShopRule(plot, { actorId: playerId, at, item, bundle, price: askFor, signAt });
    const next = withShops(plot, shops);
    plots.save(next);
    const shop = findShop(next, at);
    reporter.report({ event: 'shop_set_up', name: plot.ownerName, plot: plot.index + 1, item, bundle, price: askFor });
    return shop;
  }

  function removeShop({ playerId, at, dimensionId }) {
    const found = shopAt(at, dimensionId);
    if (!found?.shop) {
      return null;
    }
    plots.save(withShops(found.plot, removeShopRule(found.plot, { actorId: playerId, at: found.shop.at })));
    return found.shop;
  }

  // A chest the owner broke stops being a shop.
  function chestGone({ at, dimensionId }) {
    const found = shopAt(at, dimensionId);
    if (found?.shop) {
      plots.save(withShops(found.plot, found.plot.shops.filter(shop => shop !== found.shop)));
      return found.shop;
    }
    return null;
  }

  // One bundle from a shop. ownerOnline decides whether the sale is told now or kept for their
  // next visit. Returns { shop, plot, moved, paid, stockLeft }.
  function buyFromShop({ buyerId, buyerName, at, dimensionId, ownerOnline = false }) {
    const found = shopAt(at, dimensionId);
    if (!found?.shop) {
      throw new DomainError('closed', 'This shop is closed.');
    }
    const { plot, shop } = found;
    const stock = shopChests.stock(shop.at, shop.item);
    const buyerAccount = accountOf(buyerId, buyerName);
    const count = isBarter(shop) ? (carried.counts(buyerId, [shop.price.item])[shop.price.item] ?? 0) : 0;
    const deal = purchase({ plot, shop, buyer: { id: buyerId, coins: buyerAccount.coins, count }, stock });
    // Check the seller's till has room before anything moves.
    let ownerAccount = accountOf(plot.ownerId, plot.ownerName);
    ownerAccount = isBarter(shop) ? addToTill(ownerAccount, deal.credit.item, deal.credit.count) : credit(ownerAccount, deal.credit.coins);
    // Payment first.
    if (isBarter(shop)) {
      carried.take(buyerId, [deal.pay]);
    } else {
      accounts.save(debit(buyerAccount, deal.pay.coins));
    }
    const moved = shopChests.moveBundle({ at: shop.at, item: shop.item, count: deal.move.count, playerId: buyerId });
    if (moved < deal.move.count) {
      // The chest changed under us: give the payment back and keep what moved as the shop's loss.
      if (isBarter(shop)) {
        carried.give(buyerId, [deal.pay]);
      } else {
        accounts.save(credit(accountOf(buyerId, buyerName), deal.pay.coins));
      }
      reporter.report({ event: 'shop_short', plot: plot.index + 1, item: shop.item, wanted: deal.move.count, moved });
      throw new DomainError('sold_out', 'This shop ran out while you were buying. Nothing was taken.');
    }
    const paidText = isBarter(shop) ? `${deal.pay.count} ${deal.pay.item.replace(/^minecraft:/, '').replace(/_/g, ' ')}` : `${deal.pay.coins} coins`;
    if (!ownerOnline) {
      ownerAccount = noteAwaySale(ownerAccount, { buyer: buyerName, item: shop.item, count: moved, paid: paidText });
    }
    accounts.save(ownerAccount);
    reporter.report({ event: 'shop_sale', buyer: buyerName, owner: plot.ownerName, plot: plot.index + 1, item: shop.item, count: moved, paid: deal.pay });
    return { shop, plot, moved, paid: deal.pay, stockLeft: stock - moved };
  }

  // Hands the till's items over. Returns the items given.
  function collect(playerId, name) {
    const { account, items } = collectTill(accountOf(playerId, name));
    accounts.save(account);
    try {
      carried.give(playerId, items);
    } catch (error) {
      accounts.save(returnToTill(account, items));
      throw error;
    }
    return items;
  }

  function sendCoins({ fromId, fromName, toId, toName, amount }) {
    const result = transfer(accountOf(fromId, fromName), accountOf(toId, toName), amount);
    accounts.save(result.from);
    accounts.save(result.to);
    reporter.report({ event: 'coins_sent', from: fromName, to: toName, coins: Math.floor(amount) });
    return result;
  }

  // Operator tool: coins for a player found by name among saved accounts.
  function grant({ name, amount }) {
    const coins = Math.floor(Number(amount));
    if (!Number.isFinite(coins) || coins === 0) {
      throw new DomainError('bad_amount', 'Give a whole number of coins.');
    }
    const wanted = String(name ?? '').trim().toLowerCase();
    const account = accounts.all().find(entry => entry.name.toLowerCase() === wanted);
    if (!account) {
      throw new DomainError('no_account', `No account for ${name}: they need to have joined since the economy arrived.`);
    }
    const next = coins > 0 ? credit(account, coins) : debit(account, Math.min(account.coins, -coins));
    accounts.save(next);
    return next;
  }

  function status() {
    const owned = allPlots().filter(isOwned);
    const clearing = allPlots().filter(plot => plot.state === PlotState.CLEARING);
    const all = accounts.all();
    return {
      built: hallState.get() === hallSignature(),
      accounts: all.length,
      coins: all.reduce((sum, account) => sum + account.coins, 0),
      plots: owned.map(plot => ({ index: plot.index, owner: plot.ownerName, shops: plot.shops.length })),
      clearing: clearing.map(plot => plot.index),
      free: PLOT_COUNT - owned.length - clearing.length,
    };
  }

  return Object.freeze({
    resume, reclaimDue, drained,
    seen, left, overview,
    travel, returnBack,
    exchangeOffers, sellAtExchange, buyAtExchange,
    plotHere, buyPlot, plotOwnerOf,
    shopAt, shopView, setUpShop, removeShop, chestGone, buyFromShop,
    collect, sendCoins, grant, status,
    plotBounds,
  });
}
