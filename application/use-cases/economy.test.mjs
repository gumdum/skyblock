import test from 'node:test';
import assert from 'node:assert/strict';

import { createEconomy } from './economy/economy.js';
import { BUILD_MIN_Y, HALL_ARRIVAL, PLOT_COUNT, plotBounds } from '../../domain/economy/trading-hall.js';
import { IDLE_RECLAIM_MS, PlotState } from '../../domain/economy/plots.js';
import { normalizeAccount } from '../../domain/economy/wallet.js';
import { normalizePlot } from '../../domain/economy/plots.js';
import { normalizeReturnPoint } from '../../domain/expeditions/expedition-trips.js';

const M = id => `minecraft:${id}`;
const OW = 'minecraft:overworld';
const DAY = 24 * 60 * 60 * 1000;

function repository(keyOf, normalize) {
  const map = new Map();
  return {
    map,
    get: key => map.get(key) ?? null,
    save: value => map.set(keyOf(value), normalize ? normalize(value) : value),
    all: () => [...map.values()],
  };
}

// Players carry plain items (bags); chests hold stock by position.
function setup() {
  const state = { now: Date.UTC(2026, 11, 10), bags: {}, chests: {}, jobs: [], reports: [], signature: null, shortChest: false };
  const bag = playerId => (state.bags[playerId] ??= {});
  const key = at => `${at.x},${at.y},${at.z}`;
  const economy = createEconomy({
    accounts: repository(account => account.playerId, normalizeAccount),
    plots: repository(plot => plot.index, normalizePlot),
    returnPoints: repository(point => point.playerId, normalizeReturnPoint),
    hallState: { get: () => state.signature, save: value => { state.signature = value; } },
    carried: {
      counts: (playerId, ids) => Object.fromEntries(ids.map(id => [id, bag(playerId)[id] ?? 0])),
      take(playerId, items) {
        for (const { item, count } of items) {
          if ((bag(playerId)[item] ?? 0) < count) {
            throw new Error(`You no longer have enough ${item}.`);
          }
        }
        for (const { item, count } of items) {
          bag(playerId)[item] -= count;
        }
      },
      give(playerId, items) {
        for (const { item, count } of items) {
          bag(playerId)[item] = (bag(playerId)[item] ?? 0) + count;
        }
      },
    },
    shopChests: {
      stock: (at, item) => state.chests[key(at)]?.[item] ?? 0,
      moveBundle({ at, item, count, playerId }) {
        const chest = state.chests[key(at)] ?? {};
        const moved = state.shortChest ? 0 : Math.min(count, chest[item] ?? 0);
        chest[item] = (chest[item] ?? 0) - moved;
        bag(playerId)[item] = (bag(playerId)[item] ?? 0) + moved;
        return moved;
      },
    },
    builder: {
      enqueue: job => {
        if (state.jobs.some(queued => queued.key === job.key)) {
          return false;
        }
        state.jobs.push(job);
        return true;
      },
    },
    time: { now: () => state.now },
    reporter: { report: event => state.reports.push(event) },
  });
  const runJobs = () => {
    while (state.jobs.length) {
      state.jobs.shift().onDone?.();
    }
  };
  return { economy, state, bag, runJobs, key };
}

const plotSpot = (index, dx = 2, dz = 2) => ({ x: plotBounds(index).min.x + dx + 0.5, y: BUILD_MIN_Y, z: plotBounds(index).min.z + dz + 0.5 });
const block = position => ({ x: Math.floor(position.x), y: Math.floor(position.y), z: Math.floor(position.z) });

function richOwner(context, playerId = 'owner', name = 'Olive', coins = 1500) {
  context.economy.seen({ playerId, name });
  context.bag(playerId)[M('cobblestone')] = 64 * 36;
  context.economy.sellAtExchange({ playerId, name, item: M('cobblestone'), bundles: 36 }); // 72 coins, the rest granted
  context.economy.grant({ name, amount: coins - 72 });
}

test('startup builds the frame once, then every plot\'s sign', () => {
  const { economy, state, runJobs } = setup();
  economy.resume();
  assert.deepEqual(state.jobs.map(job => job.key), ['hall']);
  runJobs();
  assert.match(state.signature, /:32$/);
  economy.resume();
  assert.equal(state.jobs.length, 0, 'not rebuilt when nothing changed');
});

test('the Exchange pays coins for produce and sells seeds for coins', () => {
  const { economy, bag } = setup();
  economy.seen({ playerId: 'p', name: 'Pat' });
  bag('p')[M('wheat')] = 40;
  const offers = economy.exchangeOffers('p');
  assert.equal(offers.sell.find(entry => entry.line.item === M('wheat')).bundles, 2);
  const sold = economy.sellAtExchange({ playerId: 'p', name: 'Pat', item: M('wheat'), bundles: 2 });
  assert.equal(sold.coins, 6);
  assert.equal(bag('p')[M('wheat')], 8);
  assert.throws(() => economy.sellAtExchange({ playerId: 'p', name: 'Pat', item: M('wheat'), bundles: 1 }), /need 16 and carry 8/);
  const bought = economy.buyAtExchange({ playerId: 'p', name: 'Pat', item: M('wheat_seeds'), bundles: 2 });
  assert.equal(bought.account.coins, 0);
  assert.equal(bag('p')[M('wheat_seeds')], 16);
  assert.throws(() => economy.buyAtExchange({ playerId: 'p', name: 'Pat', item: M('wheat_seeds'), bundles: 1 }), /need 3 coins and have 0/);
});

test('travel remembers where you came from; Return takes you back from the hall only', () => {
  const { economy } = setup();
  const home = { x: 2048.5, y: 70, z: 10.5 };
  assert.throws(() => economy.travel({ playerId: 'p', position: home, dimensionId: OW, onGround: false }), /solid ground/);
  assert.deepEqual(economy.travel({ playerId: 'p', position: home, dimensionId: OW, onGround: true }), HALL_ARRIVAL);
  assert.throws(() => economy.travel({ playerId: 'p', position: HALL_ARRIVAL, dimensionId: OW, onGround: true }), /already at the Trading Hall/);
  assert.throws(() => economy.returnBack({ playerId: 'p', position: home, dimensionId: OW, onGround: true }), /from the Trading Hall/);
  assert.deepEqual(economy.returnBack({ playerId: 'p', position: HALL_ARRIVAL, dimensionId: OW, onGround: true }), { location: { x: 2048.5, y: 70, z: 10.5 }, dimensionId: OW });
  assert.throws(() => economy.returnBack({ playerId: 'p', position: HALL_ARRIVAL, dimensionId: OW, onGround: true }), /nowhere to return/);
  assert.throws(() => economy.travel({ playerId: 'p', position: { x: 0, y: 64, z: -200000 }, dimensionId: OW, onGround: true }), /Leave your expedition/);
});

test('buying a plot takes coins, marks the plot, and queues its sign', () => {
  const context = setup();
  const { economy, state } = context;
  richOwner(context);
  assert.throws(() => economy.buyPlot({ playerId: 'owner', name: 'Olive', position: HALL_ARRIVAL, dimensionId: OW }), /Stand on a plot/);
  const { plot, account } = economy.buyPlot({ playerId: 'owner', name: 'Olive', position: plotSpot(3), dimensionId: OW });
  assert.equal(plot.index, 3);
  assert.equal(account.coins, 500);
  assert.equal(economy.plotOwnerOf(3), 'owner');
  assert.equal(economy.plotOwnerOf(4), '');
  assert.ok(state.jobs.some(job => job.key === 'sign:3'));
  assert.equal(economy.plotHere({ playerId: 'owner', position: plotSpot(3), dimensionId: OW }).mine, true);
  assert.equal(economy.overview('owner').plot.index, 3);
  assert.ok(state.reports.some(report => report.event === 'plot_bought'));
});

function shopSetup({ price = { coins: 200 }, item = M('diamond_pickaxe'), bundle = 1, stock = 3 } = {}) {
  const context = setup();
  richOwner(context);
  context.economy.buyPlot({ playerId: 'owner', name: 'Olive', position: plotSpot(0), dimensionId: OW });
  const chest = block(plotSpot(0, 4, 4));
  context.state.chests[context.key(chest)] = { [item]: stock };
  const shop = context.economy.setUpShop({ playerId: 'owner', at: chest, dimensionId: OW, item, bundle, price, signAt: { ...chest, z: chest.z - 1 } });
  context.economy.seen({ playerId: 'buyer', name: 'Bea' });
  return { ...context, chest, shop };
}

test('a coin shop: the buyer pays, gets the goods, and the owner\'s wallet grows', () => {
  const context = shopSetup();
  const { economy, bag, chest, state } = context;
  assert.throws(() => economy.buyFromShop({ buyerId: 'buyer', buyerName: 'Bea', at: chest, dimensionId: OW }), /need 200 coins and have 0/);
  economy.grant({ name: 'Bea', amount: 450 });
  const sale = economy.buyFromShop({ buyerId: 'buyer', buyerName: 'Bea', at: chest, dimensionId: OW, ownerOnline: true });
  assert.equal(sale.moved, 1);
  assert.equal(sale.stockLeft, 2);
  assert.equal(bag('buyer')[M('diamond_pickaxe')], 1);
  assert.equal(economy.overview('buyer').account.coins, 250);
  assert.equal(economy.overview('owner').account.coins, 700);
  assert.equal(economy.overview('owner').account.awayLog.length, 0, 'told at once when online');
  assert.throws(() => economy.buyFromShop({ buyerId: 'owner', buyerName: 'Olive', at: chest, dimensionId: OW }), /your own shop/);
  const view = economy.shopView({ at: { ...chest, x: chest.x + 1 }, dimensionId: OW });
  assert.equal(view.stock, 2, 'the other half of a double chest shows the same shop');
  assert.ok(state.reports.some(report => report.event === 'shop_sale'));
});

test('a barter shop: wheat goes to the owner\'s till, and what sold while away is told on return', () => {
  const context = shopSetup({ price: { item: M('wheat'), count: 64 }, item: M('cooked_beef'), bundle: 8, stock: 16 });
  const { economy, bag, chest } = context;
  bag('buyer')[M('wheat')] = 130;
  economy.buyFromShop({ buyerId: 'buyer', buyerName: 'Bea', at: chest, dimensionId: OW, ownerOnline: false });
  economy.buyFromShop({ buyerId: 'buyer', buyerName: 'Bea', at: chest, dimensionId: OW, ownerOnline: false });
  assert.equal(bag('buyer')[M('wheat')], 2);
  assert.equal(bag('buyer')[M('cooked_beef')], 16);
  assert.throws(() => economy.buyFromShop({ buyerId: 'buyer', buyerName: 'Bea', at: chest, dimensionId: OW }), /sold out/);
  assert.deepEqual(economy.overview('owner').account.till, { [M('wheat')]: 128 });
  const { awayEntries } = economy.seen({ playerId: 'owner', name: 'Olive' });
  assert.equal(awayEntries.length, 2);
  assert.equal(awayEntries[0].paid, '64 wheat');
  assert.equal(economy.seen({ playerId: 'owner', name: 'Olive' }).awayEntries.length, 0, 'told once');
  const items = economy.collect('owner', 'Olive');
  assert.deepEqual(items, [{ item: M('wheat'), count: 128 }]);
  assert.equal(bag('owner')[M('wheat')], 128);
  assert.throws(() => economy.collect('owner', 'Olive'), /empty/);
});

test('a chest that empties mid-purchase gives the payment back', () => {
  const context = shopSetup();
  const { economy, chest, state } = context;
  economy.grant({ name: 'Bea', amount: 300 });
  state.shortChest = true;
  assert.throws(() => economy.buyFromShop({ buyerId: 'buyer', buyerName: 'Bea', at: chest, dimensionId: OW }), /ran out while you were buying/);
  assert.equal(economy.overview('buyer').account.coins, 300);
  assert.equal(economy.overview('owner').account.coins, 500);
});

test('the owner can close a shop, and a broken chest stops being one', () => {
  const context = shopSetup();
  const { economy, chest } = context;
  assert.throws(() => economy.removeShop({ playerId: 'buyer', at: chest, dimensionId: OW }), /Only the plot's owner/);
  assert.ok(economy.removeShop({ playerId: 'owner', at: chest, dimensionId: OW }));
  assert.equal(economy.shopView({ at: chest, dimensionId: OW }), null);
  economy.setUpShop({ playerId: 'owner', at: chest, dimensionId: OW, item: M('bread'), bundle: 1, price: { coins: 1 } });
  assert.ok(economy.chestGone({ at: chest, dimensionId: OW }));
  assert.equal(economy.chestGone({ at: chest, dimensionId: OW }), null);
});

test('sending coins between players', () => {
  const context = setup();
  richOwner(context, 'a', 'Al', 300);
  const { from, to } = context.economy.sendCoins({ fromId: 'a', fromName: 'Al', toId: 'b', toName: 'Bo', amount: 120 });
  assert.equal(from.coins, 180);
  assert.equal(to.coins, 120);
  assert.throws(() => context.economy.sendCoins({ fromId: 'b', fromName: 'Bo', toId: 'a', toName: 'Al', amount: 121 }), /need 121/);
  assert.throws(() => context.economy.grant({ name: 'Nobody', amount: 5 }), /No account/);
});

test('a plot idle 30 days is cleared once, its plain chest items go to the owner\'s till, and it goes back on sale', () => {
  const context = shopSetup();
  const { economy, state } = context;
  state.jobs.length = 0;
  state.now += IDLE_RECLAIM_MS - DAY;
  assert.deepEqual(economy.reclaimDue(), []);
  economy.seen({ playerId: 'buyer', name: 'Bea' });
  state.now += 2 * DAY;
  assert.deepEqual(economy.reclaimDue(), [0]);
  assert.deepEqual(economy.reclaimDue(), [], 'only once');
  assert.equal(economy.plotOwnerOf(0), '', 'nobody builds there while it clears');
  assert.equal(economy.status().clearing[0], 0);
  const job = state.jobs.find(entry => entry.key === 'clear:0');
  assert.deepEqual(job.tiles[0].steps.map(step => step.op), ['drain', 'fill', 'standing_sign']);
  assert.deepEqual(economy.drained(0, { [M('bread')]: 5, [M('stone')]: 64 }).kept, { [M('bread')]: 5, [M('stone')]: 64 });
  assert.deepEqual(economy.drained(0, { [M('bread')]: 5 }).kept, {}, 'a retried clearing never counts twice');
  job.onDone();
  assert.equal(economy.plotHere({ playerId: 'x', position: plotSpot(0), dimensionId: OW }).plot.state, null, 'free again');
  assert.deepEqual(economy.overview('owner').account.till, { [M('bread')]: 5, [M('stone')]: 64 });
  assert.equal(economy.overview('owner').account.coins, 500, 'coins are never touched');
  assert.equal(economy.overview('owner').plot, null);
});

test('a restart finishes a clearing that was interrupted', () => {
  const context = shopSetup();
  const { economy, state } = context;
  state.now += IDLE_RECLAIM_MS + DAY;
  economy.reclaimDue();
  state.jobs.length = 0;
  state.signature = 'done';
  economy.resume();
  assert.ok(state.jobs.some(job => job.key === 'clear:0'));
  assert.equal(economy.status().free, PLOT_COUNT - 1);
  assert.equal(economy.plotHere({ playerId: 'owner', position: plotSpot(0), dimensionId: OW }).plot.state, PlotState.CLEARING);
});
