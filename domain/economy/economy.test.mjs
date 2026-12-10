import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BUILD_MAX_Y, BUILD_MIN_Y, EXCHANGE, HALL_ARRIVAL, HALL_BOUNDS, HALL_FLOOR_Y, OVERWORLD, PLOT_COUNT, PLOT_SIZE,
  buildHallBlueprint, hallSignature, hallZoneAt, isAtExchange, isExchangeCounter, isInHall, plotBounds, plotClearingSteps,
  plotSignStep, plotSignText, plotUnderFoot,
} from './trading-hall.js';
import { HallDecision, decideHallAlteration, isBannedInHall, isFrameBlock, isShopContainer, visitorMayUse } from './hall-rules.js';
import {
  AWAY_LOG_MAX, TILL_KINDS_MAX, addAllToTill, addToTill, collectTill, credit, debit, emptyAccount, noteAwaySale, normalizeAccount,
  returnToTill, seenAt, takeAwayLog, transfer,
} from './wallet.js';
import { EXCHANGE_BUYS, EXCHANGE_SELLS, MAX_BUNDLES, buyFromExchange, sellToExchange } from './exchange-catalog.js';
import {
  IDLE_RECLAIM_MS, PLOT_PRICE, PlotState, SHOPS_PER_PLOT, buyPlot, finishReclaim, freePlot, isReclaimable, markDrained,
  normalizePlot, plotOf, startReclaim, withShops,
} from './plots.js';
import { bundlesLeft, findShop, normalizeShop, purchase, removeShop, setUpShop, shopWithSign } from './chest-shop.js';
import { GENERATOR_TIERS } from '../generators/generator-tiers.js';
import { ISLAND_CENTRE, ISLAND_HALF, isExpeditionGround } from '../expeditions/expedition-island.js';
import { LOBBY_AREA, isProtectedLobbyBlock } from '../protection/lobby.js';
import { slotAt, LOBBY_SLOT } from '../island-grid/archipelago-slots.js';

const M = id => `minecraft:${id}`;
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 10);
const at = (x, y, z) => ({ x, y, z });
const inBox = (point, box) => ['x', 'y', 'z'].every(axis => point[axis] >= box.min[axis] && point[axis] <= box.max[axis]);
const boxesMeet = (a, b) => ['x', 'y', 'z'].every(axis => Math.min(a.from[axis], a.to[axis]) <= b.max[axis] && Math.max(a.from[axis], a.to[axis]) >= b.min[axis]);

// ---- The hall --------------------------------------------------------------------------------

test('32 plots of 11 x 11, all apart, and every plot is in the hall and in the lobby slot', () => {
  assert.equal(PLOT_COUNT, 32);
  const all = Array.from({ length: PLOT_COUNT }, (_, index) => plotBounds(index));
  for (const plot of all) {
    assert.equal(plot.max.x - plot.min.x + 1, PLOT_SIZE);
    assert.equal(plot.max.z - plot.min.z + 1, PLOT_SIZE);
    assert.equal(plot.max.y - plot.min.y + 1, 20, 'build 20 high');
    assert.ok(inBox(plot.min, HALL_BOUNDS) && inBox(plot.max, HALL_BOUNDS), `plot ${plot.index} inside the hall`);
    for (const corner of [plot.min, plot.max]) {
      assert.equal(slotAt(corner), LOBBY_SLOT, 'the hall stays in the lobby slot, which protection leaves open');
    }
  }
  for (const a of all) {
    for (const b of all) {
      if (a.index < b.index) {
        const gap = Math.max(b.min.x - a.max.x, a.min.x - b.max.x, b.min.z - a.max.z, a.min.z - b.max.z) - 1;
        assert.ok(gap >= 3, `plots ${a.index} and ${b.index} have a street between them`);
      }
    }
  }
  assert.equal(plotBounds(-1), null);
  assert.equal(plotBounds(32), null);
});

test('the hall keeps clear of the lobby pad, its loaded area, Expedition Island, and its bridge', () => {
  // The bridge meets the pad's edge, as Expedition Island's does; the hall itself stays apart.
  const { min, max } = HALL_BOUNDS;
  for (let x = min.x; x <= max.x; x += 1) {
    for (let z = min.z; z <= max.z; z += 1) {
      const point = { x, y: HALL_FLOOR_Y, z };
      assert.equal(isProtectedLobbyBlock(point), false, `${x},${z} is not the lobby pad`);
      assert.equal(isExpeditionGround(point, OVERWORLD), false, `${x},${z} is not Expedition Island`);
    }
  }
  assert.ok(HALL_BOUNDS.min.z > LOBBY_AREA.max.z, 'the hall itself starts past the lobby\'s loaded chunks');
  assert.ok(HALL_BOUNDS.min.z > ISLAND_CENTRE.z + ISLAND_HALF);
  assert.ok(isInHall({ x: 0, y: 64, z: 4 }, OVERWORLD), 'the bridge starts at the pad\'s south edge');
  assert.equal(isInHall({ x: 0, y: 64, z: 3 }, OVERWORLD), false, 'the pad is the lobby\'s');
  assert.equal(isInHall({ x: 0, y: 64, z: 50 }, 'minecraft:nether'), false);
});

test('zones: plot build space, plot floor, streets, plaza, and bridge', () => {
  const plot = plotBounds(9);
  assert.deepEqual(hallZoneAt(at(plot.min.x + 3, BUILD_MIN_Y, plot.min.z + 3), OVERWORLD), { kind: 'plot', index: 9, buildable: true });
  assert.deepEqual(hallZoneAt(at(plot.max.x, BUILD_MAX_Y, plot.max.z), OVERWORLD), { kind: 'plot', index: 9, buildable: true });
  assert.deepEqual(hallZoneAt(at(plot.min.x, HALL_FLOOR_Y, plot.min.z), OVERWORLD), { kind: 'plot', index: 9, buildable: false }, 'the floor stays');
  assert.deepEqual(hallZoneAt(at(plot.min.x, BUILD_MAX_Y + 1, plot.min.z), OVERWORLD), { kind: 'plot', index: 9, buildable: false }, 'not above 20 high');
  assert.deepEqual(hallZoneAt(at(plot.max.x + 1, BUILD_MIN_Y, plot.min.z), OVERWORLD), { kind: 'frame' }, 'the street beside it');
  assert.deepEqual(hallZoneAt(at(0, BUILD_MIN_Y, 25), OVERWORLD), { kind: 'frame' }, 'the plaza');
  assert.deepEqual(hallZoneAt(at(0, BUILD_MIN_Y, 10), OVERWORLD), { kind: 'frame' }, 'the bridge');
  assert.equal(hallZoneAt(at(200, 64, 50), OVERWORLD), null);
  assert.equal(plotUnderFoot({ x: plot.min.x + 0.5, y: BUILD_MIN_Y, z: plot.min.z + 0.5 }, OVERWORLD), 9);
  assert.equal(plotUnderFoot({ x: 0.5, y: BUILD_MIN_Y, z: 25.5 }, OVERWORLD), null);
});

test('the frame never writes inside a plot\'s build space, so a rebuild never touches a shop', () => {
  const blueprint = buildHallBlueprint();
  const plots = Array.from({ length: PLOT_COUNT }, (_, index) => plotBounds(index));
  for (const step of blueprint.steps) {
    const box = step.op === 'fill' ? { from: step.from, to: step.to } : { from: step.at, to: step.at };
    for (const plot of plots) {
      assert.equal(boxesMeet(box, plot), false, `${step.op} ${step.block ?? ''} reaches into plot ${plot.index}`);
    }
    assert.ok(inBox(box.from, blueprint.bounds) && inBox(box.to, blueprint.bounds), 'every step inside the frame job\'s area');
  }
  assert.ok(!blueprint.steps.some(step => step.op === 'fill' && step.block === M('air') && step.from.y > HALL_FLOOR_Y + 1),
    'no clearing fill above the walls');
  assert.match(hallSignature(), /^\d+:32$/);
});

test('plot signs stand in the street, never on the plot, and show the owner or the price', () => {
  for (let index = 0; index < PLOT_COUNT; index += 1) {
    const step = plotSignStep(index, null, PLOT_PRICE);
    assert.equal(step.op, 'standing_sign');
    assert.deepEqual(hallZoneAt(step.at, OVERWORLD), { kind: 'frame' }, `plot ${index}'s sign`);
  }
  assert.equal(plotSignText(0, null, 1000), 'Plot 1\nFor sale\n1000 coins');
  assert.equal(plotSignText(4, { ownerId: 'p1', ownerName: 'Gumdum', state: 'owned' }, 1000), 'Plot 5\nGumdum');
  assert.equal(plotSignText(4, { ownerId: 'p1', ownerName: 'Gumdum', state: 'clearing' }, 1000), 'Plot 5\nBeing cleared');
});

test('clearing a plot counts its chests first, then empties only its build space', () => {
  const [drain, clear] = plotClearingSteps(3);
  assert.equal(drain.op, 'drain');
  assert.equal(drain.index, 3);
  assert.deepEqual(clear.from, plotBounds(3).min);
  assert.deepEqual(clear.to, plotBounds(3).max);
  assert.equal(clear.block, M('air'));
  assert.ok(clear.from.y > HALL_FLOOR_Y, 'the floor stays');
});

test('the Exchange: pad, counter, and travel arrival are on the plaza', () => {
  assert.ok(isAtExchange({ x: 0.5, y: 64, z: 26.5 }, OVERWORLD));
  assert.ok(isAtExchange({ x: 3.5, y: 64, z: 30.5 }, OVERWORLD), 'beside the counter');
  assert.equal(isAtExchange({ x: 20.5, y: 64, z: 26.5 }, OVERWORLD), false);
  assert.ok(isExchangeCounter(at(EXCHANGE.counter.min.x, HALL_FLOOR_Y + 1, EXCHANGE.counter.min.z), OVERWORLD));
  assert.ok(isExchangeCounter(EXCHANGE.sign, OVERWORLD));
  assert.equal(isExchangeCounter(at(0, HALL_FLOOR_Y, 28), OVERWORLD), false);
  assert.deepEqual(hallZoneAt(HALL_ARRIVAL, OVERWORLD), { kind: 'frame' });
});

// ---- Hall rules ------------------------------------------------------------------------------

test('only a plot\'s owner changes its build space; nobody changes the frame', () => {
  const plot = plotBounds(0);
  const inside = at(plot.min.x + 1, BUILD_MIN_Y, plot.min.z + 1);
  const owners = { 0: 'owner' };
  const decide = (actorId, position) => decideHallAlteration({ actorId, position, dimensionId: OVERWORLD, plotOwnerOf: index => owners[index] ?? '' });
  assert.equal(decide('owner', inside), HallDecision.OWNER);
  assert.equal(decide('visitor', inside), HallDecision.DENIED);
  assert.equal(decide('owner', at(plot.min.x, HALL_FLOOR_Y, plot.min.z)), HallDecision.DENIED, 'not the floor');
  assert.equal(decide('owner', at(0, 64, 25)), HallDecision.DENIED, 'not the plaza');
  assert.equal(decide('anyone', at(plotBounds(1).min.x, BUILD_MIN_Y, plotBounds(1).min.z)), HallDecision.DENIED, 'an unowned plot');
  assert.equal(decide('anyone', at(500, 64, 500)), HallDecision.OUTSIDE);
});

test('visitors may use doors, gates, and buttons; shops are chests and barrels; banned items', () => {
  for (const id of ['oak_door', 'iron_door', 'spruce_trapdoor', 'birch_fence_gate', 'stone_button', 'oak_button', 'wooden_door']) {
    assert.ok(visitorMayUse(M(id)), id);
  }
  for (const id of ['chest', 'barrel', 'frame', 'lever', 'furnace', 'spruce_standing_sign', 'crafting_table']) {
    assert.equal(visitorMayUse(M(id)), false, id);
  }
  assert.ok(isShopContainer(M('chest')) && isShopContainer(M('barrel')) && isShopContainer(M('trapped_chest')));
  assert.equal(isShopContainer(M('hopper')), false);
  assert.ok(isFrameBlock(M('frame')) && isFrameBlock(M('glow_frame')));
  for (const id of ['lava_bucket', 'flint_and_steel', 'tnt', 'piston', 'dispenser']) {
    assert.ok(isBannedInHall(M(id)), id);
  }
  assert.equal(isBannedInHall(M('water_bucket')), false);
});

// ---- Wallet ----------------------------------------------------------------------------------

test('an account keeps coins, a till, and when it was last seen; bad saved data is cleaned', () => {
  const account = normalizeAccount({ playerId: 'p1', name: 'Gum', coins: 12.7, till: { [M('wheat')]: 64, bad: 3, [M('egg')]: -1 }, lastSeen: NOW });
  assert.equal(account.coins, 12);
  assert.deepEqual(account.till, { [M('wheat')]: 64 });
  assert.equal(normalizeAccount({ coins: 5 }), null);
  assert.equal(emptyAccount('p2').coins, 0);
  assert.equal(seenAt(account, { name: 'Gumdum', now: NOW + 5 }).lastSeen, NOW + 5);
  assert.equal(seenAt(account, { name: 'Gumdum', now: NOW }).name, 'Gumdum');
});

test('coins: credit, debit, and send', () => {
  const rich = credit(emptyAccount('a'), 100);
  assert.equal(rich.coins, 100);
  assert.equal(debit(rich, 40).coins, 60);
  assert.throws(() => debit(rich, 101), /need 101 coins and have 100/);
  const { from, to } = transfer(rich, emptyAccount('b'), 30);
  assert.equal(from.coins, 70);
  assert.equal(to.coins, 30);
  assert.throws(() => transfer(rich, emptyAccount('b'), 0), /whole number above 0/);
  assert.throws(() => transfer(rich, emptyAccount('b'), 2.5 - 3), /whole number above 0/);
  assert.throws(() => transfer(rich, rich, 5), /yourself/);
  assert.throws(() => transfer(rich, emptyAccount('b'), 500), /need 500/);
});

test('the till adds up, empties in one go, and refuses a 65th kind of item', () => {
  let account = addToTill(emptyAccount('a'), M('wheat'), 64);
  account = addToTill(account, M('wheat'), 32);
  assert.equal(account.till[M('wheat')], 96);
  const { account: emptied, items } = collectTill(account);
  assert.deepEqual(items, [{ item: M('wheat'), count: 96 }]);
  assert.deepEqual(emptied.till, {});
  assert.throws(() => collectTill(emptied), /empty/);
  assert.deepEqual(returnToTill(emptied, items).till, { [M('wheat')]: 96 });
  let full = emptyAccount('a');
  for (let kind = 0; kind < TILL_KINDS_MAX; kind += 1) {
    full = addToTill(full, `minecraft:item_${kind}`, 1);
  }
  assert.throws(() => addToTill(full, M('wheat'), 1), /Till is full/);
  assert.equal(addToTill(full, 'minecraft:item_0', 1).till['minecraft:item_0'], 2, 'a kind already there still fits');
  const { kept, lost } = addAllToTill(full, { 'minecraft:item_1': 2, [M('egg')]: 3 });
  assert.deepEqual(kept, { 'minecraft:item_1': 2 });
  assert.deepEqual(lost, { [M('egg')]: 3 });
});

test('the away log keeps the last sales and empties once read', () => {
  let account = emptyAccount('a');
  for (let sale = 0; sale < AWAY_LOG_MAX + 3; sale += 1) {
    account = noteAwaySale(account, { buyer: `B${sale}`, item: M('bread'), count: 1, paid: '5 coins' });
  }
  assert.equal(account.awayLog.length, AWAY_LOG_MAX);
  assert.equal(account.awayLog.at(-1).buyer, `B${AWAY_LOG_MAX + 2}`);
  const { account: read, entries } = takeAwayLog(account);
  assert.equal(entries.length, AWAY_LOG_MAX);
  assert.equal(read.awayLog.length, 0);
});

// ---- The Exchange ----------------------------------------------------------------------------

test('the Exchange sells nothing that skips the grind', () => {
  const generatorItems = new Set(GENERATOR_TIERS.flatMap(tier => tier.cost.map(line => line.item)));
  const grind = /(_ore|ingot|raw_|diamond|emerald|netherite|redstone|lapis|coal|ancient_debris|quartz|amethyst|copper|iron|gold)/;
  for (const entry of EXCHANGE_SELLS) {
    assert.equal(generatorItems.has(entry.item), false, `${entry.item} is a generator upgrade material`);
    assert.doesNotMatch(entry.item, grind, entry.item);
  }
});

test('Exchange lines are whole, unique, and cheap enough that selling never beats buying back', () => {
  for (const list of [EXCHANGE_BUYS, EXCHANGE_SELLS]) {
    assert.equal(new Set(list.map(entry => entry.item)).size, list.length, 'one line per item');
    for (const entry of list) {
      assert.ok(Number.isInteger(entry.bundle) && entry.bundle >= 1 && Number.isInteger(entry.coins) && entry.coins >= 1, entry.item);
    }
  }
  for (const sold of EXCHANGE_SELLS) {
    const bought = EXCHANGE_BUYS.find(entry => entry.item === sold.item);
    if (bought) {
      assert.ok(bought.coins / bought.bundle < sold.coins / sold.bundle, `${sold.item}: no profit selling back what you bought`);
    }
  }
  const cobble = EXCHANGE_BUYS.find(entry => entry.item === M('cobblestone'));
  assert.ok(PLOT_PRICE / cobble.coins * cobble.bundle >= 30000, 'a plot is a lot of cobblestone');
});

test('selling to and buying from the Exchange', () => {
  assert.deepEqual(sellToExchange(M('wheat'), 2, 40), { take: { item: M('wheat'), count: 32 }, coins: 6 });
  assert.throws(() => sellToExchange(M('wheat'), 3, 40), /need 48 and carry 40/);
  assert.throws(() => sellToExchange(M('diamond'), 1, 64), /does not buy/);
  assert.throws(() => sellToExchange(M('wheat'), 0, 64), /between 1 and/);
  assert.throws(() => sellToExchange(M('wheat'), MAX_BUNDLES + 1, 99999), /between 1 and/);
  assert.deepEqual(buyFromExchange(M('name_tag'), 2), { give: { item: M('name_tag'), count: 2 }, coins: 120 });
  assert.throws(() => buyFromExchange(M('iron_ingot'), 1), /does not sell/);
});

// ---- Plots -----------------------------------------------------------------------------------

const buyer = { id: 'p1', name: 'Gumdum' };
const funded = coins => credit(emptyAccount('p1'), coins);

test('buying a plot: one each, paid in coins, and only a free one', () => {
  const { plot, account } = buyPlot({ plots: [], index: 4, plot: null, account: funded(1500), buyer, now: NOW });
  assert.equal(account.coins, 500);
  assert.equal(plot.ownerId, 'p1');
  assert.equal(plot.state, PlotState.OWNED);
  assert.equal(plot.boughtAt, NOW);
  assert.equal(plotOf([plot], 'p1'), plot);
  assert.throws(() => buyPlot({ plots: [plot], index: 5, plot: null, account: funded(5000), buyer, now: NOW }), /already have a plot/);
  assert.throws(() => buyPlot({ plots: [plot], index: 4, plot, account: funded(5000), buyer, now: NOW }), /already yours/);
  assert.throws(() => buyPlot({ plots: [plot], index: 4, plot, account: credit(emptyAccount('p2'), 5000), buyer: { id: 'p2', name: 'Sam' }, now: NOW }), /belongs to Gumdum/);
  assert.throws(() => buyPlot({ plots: [], index: 4, plot: null, account: funded(999), buyer, now: NOW }), /costs 1000 coins and you have 999/);
  assert.throws(() => buyPlot({ plots: [], index: 40, plot: null, account: funded(5000), buyer, now: NOW }), /Stand on a plot/);
  const clearing = startReclaim(plot);
  assert.throws(() => buyPlot({ plots: [clearing], index: 4, plot: clearing, account: credit(emptyAccount('p2'), 5000), buyer: { id: 'p2', name: 'Sam' }, now: NOW }), /being cleared/);
  assert.ok(buyPlot({ plots: [], index: 4, plot: freePlot(4), account: funded(1000), buyer, now: NOW }).plot.ownerId);
});

test('idle plots go back on sale after 30 days away, counting from purchase if never seen', () => {
  const { plot } = buyPlot({ plots: [], index: 1, plot: null, account: funded(1000), buyer, now: NOW });
  assert.equal(isReclaimable(plot, NOW, NOW + IDLE_RECLAIM_MS - 1), false);
  assert.equal(isReclaimable(plot, NOW, NOW + IDLE_RECLAIM_MS), true);
  assert.equal(isReclaimable(plot, 0, NOW + 29 * DAY), false, 'never seen: counts from purchase');
  assert.equal(isReclaimable(plot, NOW + 10 * DAY, NOW + 35 * DAY), false, 'seen since');
  const clearing = startReclaim(withShops(plot, [normalizeShop({ at: plotBounds(1).min, item: M('bread'), bundle: 1, price: { coins: 3 } })]));
  assert.equal(clearing.state, PlotState.CLEARING);
  assert.equal(clearing.ownerId, 'p1', 'the owner is kept until their chests are counted');
  assert.deepEqual(clearing.shops, []);
  assert.equal(isReclaimable(clearing, 0, NOW * 2), false);
  assert.equal(markDrained(clearing).drained, true);
  assert.deepEqual(finishReclaim(clearing), freePlot(1));
  assert.equal(normalizePlot({ index: 99 }), null);
});

// ---- Chest shops -----------------------------------------------------------------------------

const ownedPlot = () => buyPlot({ plots: [], index: 0, plot: null, account: funded(1000), buyer, now: NOW }).plot;
const chestAt = (dx = 1, dz = 1) => at(plotBounds(0).min.x + dx, BUILD_MIN_Y, plotBounds(0).min.z + dz);

test('setting up a shop: owner only, on the plot, a sane price, up to 8', () => {
  const plot = ownedPlot();
  const shops = setUpShop(plot, { actorId: 'p1', at: chestAt(), item: M('diamond_pickaxe'), bundle: 1, price: { item: M('wheat'), count: 64 }, signAt: chestAt(1, 0) });
  assert.equal(shops.length, 1);
  assert.deepEqual(shops[0].price, { item: M('wheat'), count: 64 });
  assert.deepEqual(shops[0].signAt, chestAt(1, 0));
  const replaced = setUpShop(withShops(plot, shops), { actorId: 'p1', at: chestAt(), item: M('diamond_pickaxe'), bundle: 1, price: { coins: 200 } });
  assert.equal(replaced.length, 1, 'the same chest is replaced, not added');
  assert.deepEqual(replaced[0].price, { coins: 200 });
  assert.throws(() => setUpShop(plot, { actorId: 'p2', at: chestAt(), item: M('bread'), bundle: 1, price: { coins: 1 } }), /Only the plot's owner/);
  assert.throws(() => setUpShop(plot, { actorId: 'p1', at: at(0, 64, 25), item: M('bread'), bundle: 1, price: { coins: 1 } }), /must stand on your plot/);
  assert.throws(() => setUpShop(plot, { actorId: 'p1', at: chestAt(), item: M('bread'), bundle: 0, price: { coins: 1 } }), /Sell between 1/);
  assert.throws(() => setUpShop(plot, { actorId: 'p1', at: chestAt(), item: M('bread'), bundle: 1, price: { coins: 0 } }), /Ask for between 1 and 1000000 coins/);
  assert.throws(() => setUpShop(plot, { actorId: 'p1', at: chestAt(), item: M('bread'), bundle: 1, price: { item: M('wheat'), count: 9999 } }), /of one item/);
  assert.throws(() => setUpShop(plot, { actorId: 'p1', at: chestAt(), item: '', bundle: 1, price: { coins: 1 } }), /in the chest first/);
  let many = plot;
  for (let n = 0; n < SHOPS_PER_PLOT; n += 1) {
    many = withShops(many, setUpShop(many, { actorId: 'p1', at: chestAt(n + 1, 3), item: M('bread'), bundle: 1, price: { coins: 1 } }));
  }
  assert.equal(many.shops.length, 8);
  assert.throws(() => setUpShop(many, { actorId: 'p1', at: chestAt(1, 6), item: M('bread'), bundle: 1, price: { coins: 1 } }), /holds 8 shop chests/);
  assert.equal(removeShop(many, { actorId: 'p1', at: chestAt(1, 3) }).length, 7);
  assert.throws(() => removeShop(many, { actorId: 'p2', at: chestAt(1, 3) }), /Only the plot's owner/);
});

test('a double chest\'s other half finds its shop; a sign finds its shop', () => {
  const plot = withShops(ownedPlot(), setUpShop(ownedPlot(), { actorId: 'p1', at: chestAt(2, 2), item: M('bread'), bundle: 4, price: { coins: 2 }, signAt: chestAt(2, 1) }));
  assert.ok(findShop(plot, chestAt(2, 2)));
  assert.ok(findShop(plot, chestAt(3, 2)), 'the half beside it');
  assert.equal(findShop(plot, chestAt(4, 2)), null);
  assert.equal(findShop(plot, { ...chestAt(2, 2), y: BUILD_MIN_Y + 1 }), null, 'not the block above');
  assert.ok(shopWithSign(plot, chestAt(2, 1)));
  assert.equal(shopWithSign(plot, chestAt(5, 5)), null);
});

test('buying from a shop: coins or barter, stock checked, never your own', () => {
  const coinShop = normalizeShop({ at: chestAt(), item: M('diamond_pickaxe'), bundle: 1, price: { coins: 200 } });
  const barterShop = normalizeShop({ at: chestAt(2, 2), item: M('cooked_beef'), bundle: 8, price: { item: M('wheat'), count: 64 } });
  const plot = withShops(ownedPlot(), [coinShop, barterShop]);
  const visitor = { id: 'p2', coins: 250, count: 70 };
  assert.deepEqual(purchase({ plot, shop: coinShop, buyer: visitor, stock: 3 }), {
    pay: { coins: 200 }, move: { item: M('diamond_pickaxe'), count: 1 }, credit: { coins: 200 },
  });
  assert.deepEqual(purchase({ plot, shop: barterShop, buyer: visitor, stock: 8 }).pay, { item: M('wheat'), count: 64 });
  assert.throws(() => purchase({ plot, shop: barterShop, buyer: visitor, stock: 7 }), /sold out/);
  assert.throws(() => purchase({ plot, shop: coinShop, buyer: { ...visitor, coins: 199 }, stock: 3 }), /need 200 coins and have 199/);
  assert.throws(() => purchase({ plot, shop: barterShop, buyer: { ...visitor, count: 63 }, stock: 8 }), /need 64 and carry 63/);
  assert.throws(() => purchase({ plot, shop: coinShop, buyer: { id: 'p1', coins: 999, count: 0 }, stock: 3 }), /your own shop/);
  assert.throws(() => purchase({ plot: startReclaim(plot), shop: coinShop, buyer: visitor, stock: 3 }), /closed/);
  assert.equal(bundlesLeft(barterShop, 30), 3);
  assert.equal(bundlesLeft(barterShop, -1), 0);
});

test('the frame builds in two tiles: the bridge by the lobby, then the hall clear of the lobby\'s chunks', () => {
  const blueprint = buildHallBlueprint();
  const [bridge, hall] = blueprint.tiles;
  assert.equal(bridge.steps.length + hall.steps.length, blueprint.steps.length);
  for (const tile of blueprint.tiles) {
    for (const step of tile.steps) {
      for (const point of step.op === 'fill' ? [step.from, step.to] : [step.at]) {
        assert.ok(inBox(point, tile.bounds), `${step.op} at ${JSON.stringify(point)} inside its tile`);
      }
    }
  }
  assert.ok(Math.floor(hall.bounds.min.z / 16) > Math.floor(LOBBY_AREA.max.z / 16), 'the hall tile loads no lobby chunk');
});
