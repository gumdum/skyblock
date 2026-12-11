// Runs gumdum_skyblock_main and every companion add-on together against a fake Bedrock, the way a
// server with the whole set installed would: protection, waypoints with the tracker switch,
// challenges with the daily reward and starter kit, ore generators, hardcore hearts, teams,
// expeditions, achievements, the Trading Hall, and the lumberjack, all talking over the companion
// contract.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./test-support/fake-loader.mjs', import.meta.url);

const fake = await import('@minecraft/server');
const realLog = console.log;
const realWarn = console.warn;
const warnings = [];
console.log = () => {};
console.warn = (...args) => warnings.push(args.join(' '));
await import('./main.js');
await import('./protection/main.js');
await import('./waypoints/main.js');
await import('./challenges/main.js');
await import('./generators/main.js');
await import('./hardcore-hearts/main.js');
await import('./teams/main.js');
await import('./expeditions/main.js');
await import('./achievements/main.js');
await import('./economy/main.js');
await import('./lumberjack/main.js');
await import('./downloads/main.js');
const { slotCenter } = await import('../../domain/island-grid/archipelago-slots.js');
const { HEARTS_MARKER, HEARTS_OFF } = await import('../hud/hardcore-hearts-token.js');
const { ISLAND_ARRIVAL, gateLayout } = await import('../../domain/expeditions/expedition-island.js');
const { challengesIn } = await import('../../domain/challenges/challenge-catalog.js');
const { blueprintFor } = await import('../../domain/expeditions/blueprints/index.js');
const { instanceCentre, instanceIndexAt } = await import('../../domain/expeditions/instance-pool.js');
const { BUILD_MIN_Y, plotBounds } = await import('../../domain/economy/trading-hall.js');

const commands = new Map();
fake.system.beforeEvents.startup.fire({
  customCommandRegistry: { registerCommand: (definition, callback) => commands.set(definition.name, callback) },
});
fake.world.afterEvents.worldLoad.fire({});

async function until(predicate, limit = 3000) {
  for (let tick = 0; tick < limit; tick += 1) {
    if (predicate()) {
      return;
    }
    await fake.advanceTicks(1);
  }
  throw new Error('condition not reached');
}

const plain = text => String(text ?? '').replace(/§./g, '');
// The Realm Book's buttons: Skyblock first, then the companion add-ons by label, then Help.
const HUB = ['Skyblock', 'Achievements', 'Challenges', 'Download My Islands', 'Expeditions', 'Island Team', 'Lumberjack', 'Ore Generator', 'Trading Hall', 'Visit Islands', 'Waypoints', 'Help'];
const hub = label => ({ selection: HUB.indexOf(label) });
let pat;
let sam;

function openBook(player) {
  const book = player.items.find(item => item?.typeId?.startsWith('gumdum:realm_book'));
  fake.world.afterEvents.itemUse.fire({ itemStack: book, source: player });
}

function blockEvent(player, location) {
  return { player, block: { location, dimension: { id: 'minecraft:overworld' } }, cancel: false };
}

test('two players join and get archipelagos', async () => {
  pat = fake.createPlayer('-1', 'Pat');
  sam = fake.createPlayer('-2', 'Sam');
  fake.players.push(pat, sam);
  fake.formAnswers.push({ selection: 0 });
  fake.world.afterEvents.playerSpawn.fire({ player: pat, initialSpawn: true });
  await until(() => Math.hypot(pat.location.x, pat.location.z) > 500);
  fake.formAnswers.push({ selection: 0 });
  fake.world.afterEvents.playerSpawn.fire({ player: sam, initialSpawn: true });
  await until(() => sam.messages.some(text => text.includes('Building your home island')));
});

test('the Realm Book lists the companion add-ons after Skyblock', async () => {
  fake.formAnswers.push('close');
  openBook(pat);
  await until(() => fake.shownForms.some(form => form.title.includes('Gumdum Realm Book')));
  const hub = fake.shownForms.findLast(form => form.title.includes('Gumdum Realm Book'));
  const labels = hub.parts.filter(part => part.type === 'button').map(part => plain(part.args[0]).split('\n')[0]);
  assert.deepEqual(labels, HUB);
});

test('only the owner can build on their islands until they trust someone', async () => {
  const onPats = { x: pat.location.x + 3, y: 64, z: pat.location.z + 3 };
  const stranger = blockEvent(sam, onPats);
  fake.world.beforeEvents.playerBreakBlock.fire(stranger);
  assert.equal(stranger.cancel, true);
  const using = blockEvent(sam, onPats);
  fake.world.beforeEvents.playerInteractWithBlock.fire(using);
  assert.equal(using.cancel, true, 'chests and doors too');
  await fake.advanceTicks(2);
  assert.ok(sam.messages.some(text => plain(text).includes("This is Pat's island")));
  const owner = blockEvent(pat, onPats);
  fake.world.beforeEvents.playerBreakBlock.fire(owner);
  assert.equal(owner.cancel, false);

  // Pat: book -> Island Team -> Invite a Player -> Sam as member -> (page again) close.
  fake.formAnswers.push(hub('Island Team'), { selection: 0 }, { formValues: [undefined, 0, 0] }, 'close');
  openBook(pat);
  await until(() => pat.messages.some(text => plain(text).includes('Invite sent: Sam')));
  const invited = blockEvent(sam, onPats);
  fake.world.beforeEvents.playerBreakBlock.fire(invited);
  assert.equal(invited.cancel, true, 'an invite alone gives no access');
  assert.ok(sam.messages.some(text => plain(text).includes('Pat invited you')));
  // Sam: book -> Island Team -> Invites -> Pat's Team -> Join -> (page again) close.
  fake.formAnswers.push(hub('Island Team'), { selection: 0 }, { selection: 0 }, { selection: 0 }, 'close');
  openBook(sam);
  await until(() => sam.messages.some(text => plain(text).includes("You joined Pat's team")));
  assert.ok(pat.messages.some(text => plain(text).includes('Sam joined your team')));
  const trusted = blockEvent(sam, onPats);
  fake.world.beforeEvents.playerBreakBlock.fire(trusted);
  assert.equal(trusted.cancel, false);

  const lobby = blockEvent(sam, { x: 20, y: 64, z: 20 });
  fake.world.beforeEvents.playerInteractWithBlock.fire({ ...lobby, blockFace: 'Up', itemStack: { typeId: 'minecraft:dirt' } });
  assert.equal(lobby.cancel, false, 'outside any island anyone may build');

  // Sam stands outside Pat's square and places a block across its edge.
  const edge = slotCenter(1).x - 512;
  const across = { ...blockEvent(sam, { x: edge - 1, y: 64, z: slotCenter(1).z }), blockFace: 'East', itemStack: { typeId: 'minecraft:dirt' } };
  const outsideOnly = { ...blockEvent(sam, { x: edge - 1, y: 64, z: slotCenter(1).z }), blockFace: 'West', itemStack: { typeId: 'minecraft:dirt' } };
  fake.world.beforeEvents.playerInteractWithBlock.fire(outsideOnly);
  assert.equal(outsideOnly.cancel, false, 'placing away from the border is fine');
  const stranger2 = fake.createPlayer('-3', 'Kim');
  const crossing = { ...across, player: stranger2, cancel: false };
  fake.world.beforeEvents.playerInteractWithBlock.fire(crossing);
  assert.equal(crossing.cancel, true, 'placing into the square from outside is stopped');
  const elsewhere = { player: sam, target: { typeId: 'minecraft:cow', location: onPats, dimension: { id: 'minecraft:overworld' } }, cancel: false };
  fake.world.beforeEvents.playerInteractWithEntity.fire(elsewhere);
  assert.equal(elsewhere.cancel, false, 'trusted players may use animals too');
  const unclaimed = blockEvent(pat, { ...slotCenter(40), y: 64 });
  fake.world.beforeEvents.playerBreakBlock.fire(unclaimed);
  assert.equal(unclaimed.cancel, false);
});

test('visitors warp to an open island, get kicked and banned, and teams chat', async () => {
  const lee = fake.createPlayer('-4', 'Lee');
  fake.players.push(lee);
  fake.formAnswers.push({ selection: 0 });
  fake.world.afterEvents.playerSpawn.fire({ player: lee, initialSpawn: true });
  await until(() => lee.messages.some(text => text.includes('Building your home island')));
  // Lee's home island is built (and Lee moved onto it) before she warps anywhere.
  await until(() => lee.messages.some(text => plain(text).includes('Welcome home')), 6000);

  // Nobody sets a warp any more (Gumdum, 2026-12-10): every island's warp is its home pad, the
  // bedrock block under its spawn. Pat's island page says so, with no Set Warp button.
  const patPad = [...fake.blocks].map(([key, id]) => [key.split(',').map(Number), id])
    .find(([[x, , z], id]) => id === 'minecraft:bedrock' && Math.hypot(x - slotCenter(1).x, z - slotCenter(1).z) < 64)?.[0];
  assert.ok(patPad, "Pat's home island has its bedrock pad");
  const warpSpot = { x: patPad[0] + 0.5, y: patPad[1] + 1, z: patPad[2] + 0.5 };
  lee.isOnGround = true;
  fake.formAnswers.push(hub('Visit Islands'), { selection: 1 }, 'close');
  openBook(pat);
  await until(() => fake.shownForms.some(form => form.player === 'Pat' && form.title.includes("Pat's Island")));
  const islandPage = fake.shownForms.findLast(form => form.player === 'Pat' && form.title.includes("Pat's Island"));
  const islandButtons = islandPage.parts.filter(part => part.type === 'button').map(part => plain(part.args[0]).split('\n')[0]);
  assert.ok(!islandButtons.some(label => label.includes('Warp')), 'no Set Warp or Remove Warp');
  assert.ok(islandPage.parts.some(part => plain(part.args?.[0] ?? '').includes('Visitors land on your home pad')));
  await fake.advanceTicks(2);

  // Lee: book -> Visit Islands -> (My Island, Manage Your Island, then) Pat's Island, and stands still.
  fake.formAnswers.push(hub('Visit Islands'), { selection: 2 });
  openBook(lee);
  await until(() => lee.messages.some(text => plain(text).includes("Warping to Pat's island")));
  const visitPage = fake.shownForms.findLast(form => form.player === 'Lee' && form.title.includes('Visit Islands'));
  assert.deepEqual(visitPage.parts.filter(part => part.type === 'button').map(part => plain(part.args[0]).split('\n')[0]).slice(0, 3), ['My Island', 'Manage Your Island', "Pat's Island"]);
  await until(() => lee.messages.some(text => plain(text).includes("Welcome to Pat's island")), 200);
  assert.deepEqual(lee.location, warpSpot, 'on the pad');
  assert.equal(lee.lastEffect.id, 'slow_falling');
  const visiting = blockEvent(lee, { x: warpSpot.x, y: warpSpot.y - 1, z: warpSpot.z });
  fake.world.beforeEvents.playerBreakBlock.fire(visiting);
  assert.equal(visiting.cancel, true, 'visitors cannot build');

  // Pat: book -> Visit Islands -> Manage Your Island -> (Close Island) Visitors -> Lee -> Kick.
  fake.formAnswers.push(hub('Visit Islands'), { selection: 1 }, { selection: 1 }, { selection: 0 }, { selection: 1 }, 'close');
  openBook(pat);
  await until(() => plain(lee.messages.at(-1)).includes('sent you back to the lobby'));
  assert.deepEqual(lee.location, { x: 0.5, y: 64, z: 0.5 });

  // From the lobby Lee cannot warp (Gumdum, 2026-12-07: visit an island from an island), and
  // My Island takes her home from anywhere: book -> Visit Islands -> (My Island, Return, Manage
  // Your Island, then) Pat's Island; then book -> Visit Islands -> My Island.
  fake.formAnswers.push(hub('Visit Islands'), { selection: 3 });
  openBook(lee);
  await until(() => lee.messages.some(text => plain(text).includes('Warps leave from an island')));
  assert.deepEqual(lee.location, { x: 0.5, y: 64, z: 0.5 }, 'no warm-up started');
  fake.formAnswers.push(hub('Visit Islands'), { selection: 0 });
  openBook(lee);
  await until(() => plain(lee.messages.at(-1) ?? '').includes('Home sweet home'));
  assert.ok(Math.hypot(lee.location.x, lee.location.z) > 500, 'home on her own island');
  lee.location = { x: 0.5, y: 64, z: 0.5 };

  // Pat: book -> Visit Islands -> Manage Your Island -> (Close Island, Visitors) Ban a Player -> Lee;
  // then Lee bridges back in.
  fake.formAnswers.push(hub('Visit Islands'), { selection: 1 }, { selection: 2 }, { formValues: [undefined, 0] }, 'close');
  openBook(pat);
  await until(() => pat.messages.some(text => plain(text).includes("Lee is banned from Pat's island")));
  lee.location = { ...warpSpot };
  await until(() => lee.location.x === 0.5, 40);
  assert.ok(lee.messages.some(text => plain(text).includes("You are banned from Pat's island")));

  // Team chat reaches Pat's team only.
  const before = lee.messages.length;
  commands.get('skyblock:teamchat')({ sourceEntity: sam }, '§chello team');
  await fake.advanceTicks(2);
  assert.equal(plain(pat.messages.at(-1)), "[Pat's Team] Sam: hello team");
  assert.equal(plain(sam.messages.at(-1)), "[Pat's Team] Sam: hello team");
  assert.equal(lee.messages.length, before, 'Lee is not on the team');
  fake.players.splice(fake.players.indexOf(lee), 1);
  fake.world.afterEvents.playerLeave.fire({ playerId: lee.id });
});

test('a saved waypoint shows on the display and the Realm Book switch hides it', async () => {
  // Book -> Waypoints -> Save This Spot -> name it -> (page again) close.
  fake.formAnswers.push(hub('Waypoints'), { selection: 1 }, { formValues: [undefined, 'Iron Island'] }, 'close');
  openBook(pat);
  await until(() => pat.messages.some(text => plain(text).includes('Saved Iron Island')));
  pat.location = { x: pat.location.x, y: pat.location.y, z: pat.location.z - 30 };
  pat.rotation = { x: 0, y: 0 };
  await until(() => plain(pat.actionBar).includes('⚑ Iron Island ↑ 30m'), 100);
  assert.ok(plain(pat.actionBar).includes('XYZ'), 'the tracker joins the normal display line');

  // Book -> Waypoints -> Tracker: On (turns it off) -> (page again: switch, save, Iron Island, Back) Back -> (hub) close.
  fake.formAnswers.push(hub('Waypoints'), { selection: 0 }, { selection: 3 }, 'close');
  openBook(pat);
  await until(() => pat.messages.some(text => plain(text).includes('Tracker off')));
  await until(() => !plain(pat.actionBar).includes('⚑'), 200);
  const waypointsPage = fake.shownForms.findLast(form => form.title.includes('Waypoints'));
  assert.ok(plain(waypointsPage.parts.find(part => part.type === 'button').args[0]).startsWith('Tracker: Off'));
  await until(() => fake.shownForms.at(-1).title.includes('Gumdum Realm Book'), 20);
  assert.ok(!plain(sam.actionBar).includes('⚑'), 'waypoints are private');
});

const carried = (player, id) => player.items.filter(item => item?.typeId === id).reduce((sum, item) => sum + item.amount, 0);

test('first-run players get a starter kit, a daily reward, and challenge rewards', async () => {
  await until(() => carried(pat, 'minecraft:bucket') === 1 && carried(sam, 'minecraft:bucket') === 1, 100);
  assert.equal(carried(pat, 'minecraft:bread'), 6);
  assert.equal(carried(pat, 'minecraft:torch'), 4);
  assert.ok(pat.messages.some(text => plain(text).includes('starter kit')));
  await until(() => pat.messages.some(text => plain(text).includes('daily reward is ready')), 400);
  await until(() => plain(pat.actionBar).includes('Daily reward ready'), 100);

  // Book -> Challenges -> Daily Reward -> (page again) close.
  fake.formAnswers.push(hub('Challenges'), { selection: 0 }, 'close');
  openBook(pat);
  await until(() => pat.messages.some(text => plain(text).includes('Day 1 reward: Bread ×4')));
  assert.equal(carried(pat, 'minecraft:bread'), 10);
  await until(() => !plain(pat.actionBar).includes('Daily reward ready'), 200);
  const buttonsOf = form => form.parts.filter(part => part.type === 'button').map(part => plain(part.args[0]));
  await until(() => fake.shownForms.filter(form => form.title.includes('Challenges')).length === 2, 20);
  const overview = fake.shownForms.at(-1);
  assert.deepEqual(buttonsOf(overview).map(label => label.split('\n')[0]), ['Daily Reward', 'Sprout (0/8)', 'Settler Locked', 'Builder Locked', 'Master Locked', 'Back']);
  assert.ok(buttonsOf(overview)[0].includes('back tomorrow for day 2'));

  // Book -> Challenges -> Sprout -> Timber (after Rank Up), holding 16 logs -> (Sprout again) close.
  pat.items[20] = new fake.ItemStack('minecraft:oak_log', 16);
  fake.formAnswers.push(hub('Challenges'), { selection: 1 }, { selection: 1 }, 'close');
  openBook(pat);
  await until(() => pat.messages.some(text => plain(text).includes('Challenge complete: Timber!')));
  assert.equal(carried(pat, 'minecraft:bone_meal'), 8);
  assert.equal(carried(pat, 'minecraft:oak_log'), 16, 'collect challenges never take items');
  await until(() => fake.shownForms.filter(form => form.title.includes('Sprout')).length === 2, 20);
  assert.ok(buttonsOf(fake.shownForms.at(-1))[0].startsWith('Rank Up 10 levels'), 'Rank Up comes first on a tier page');
  assert.ok(buttonsOf(fake.shownForms.at(-1))[1].startsWith('Timber! Done'));
  assert.equal(carried(sam, 'minecraft:bone_meal'), 0);
});

test('a generator on your island sometimes makes ore, and upgrading takes the cost', async () => {
  const at = { x: Math.floor(pat.location.x) + 5, y: 70, z: Math.floor(pat.location.z) + 5 };
  const key = ({ x, y, z }) => `${x},${y},${z}`;
  fake.blocks.set(key({ ...at, x: at.x - 1 }), 'minecraft:lava');
  fake.blocks.set(key({ ...at, x: at.x + 1 }), 'minecraft:flowing_water');
  const mine = () => fake.world.afterEvents.playerBreakBlock.fire({
    player: pat, dimension: pat.dimension, block: { location: at, dimension: pat.dimension }, brokenBlockPermutation: { type: { id: 'minecraft:cobblestone' } },
  });
  const realRandom = Math.random;
  Math.random = () => 0.99;
  try {
    // A player sliding their own cobblestone in straight away gets nothing.
    fake.blocks.delete(key(at));
    mine();
    await fake.advanceTicks(2);
    fake.blocks.set(key(at), 'minecraft:cobblestone');
    await fake.advanceTicks(4);
    assert.equal(fake.blocks.get(key(at)), 'minecraft:cobblestone');

    // The generator's own block, formed about a second later, can become ore.
    fake.blocks.delete(key(at));
    mine();
    await fake.advanceTicks(24);
    fake.blocks.set(key(at), 'minecraft:cobblestone');
    await fake.advanceTicks(4);
    assert.equal(fake.blocks.get(key(at)), 'minecraft:iron_ore');
  } finally {
    Math.random = realRandom;
  }

  pat.items[25] = new fake.ItemStack('minecraft:cobblestone', 64);
  for (const slot of [26, 27, 28]) {
    pat.items[slot] = new fake.ItemStack('minecraft:cobblestone', 64);
  }
  pat.items[29] = new fake.ItemStack('minecraft:coal', 40);
  pat.items[30] = new fake.ItemStack('minecraft:iron_ingot', 16);
  // Book -> Ore Generator -> Upgrade -> confirm -> (page again) close.
  fake.formAnswers.push(hub('Ore Generator'), { selection: 0 }, { selection: 0 }, 'close');
  openBook(pat);
  await until(() => pat.messages.some(text => plain(text).includes('Your generator is now Tier 2 Copper')));
  assert.equal(carried(pat, 'minecraft:cobblestone'), 0);
  assert.equal(carried(pat, 'minecraft:coal'), 8);
  assert.equal(carried(pat, 'minecraft:iron_ingot'), 0);
});

test('one axe chop fells a tree on your island, crouching takes one log, and the lobby is left alone', async () => {
  const durability = { damage: 0, maxDurability: 250 };
  const axe = new fake.ItemStack('minecraft:iron_axe');
  axe.getComponent = name => (name === 'minecraft:durability' ? durability : undefined);
  pat.equipment.set('Mainhand', axe);
  const plantOak = base => {
    for (let dy = 0; dy < 6; dy += 1) {
      fake.blocks.set(`${base.x},${base.y + dy},${base.z}`, 'minecraft:oak_log');
    }
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      fake.blocks.set(`${base.x + dx},${base.y + 5},${base.z + dz}`, 'minecraft:oak_leaves');
    }
  };
  const chop = (location, sneaking = false) => {
    pat.isSneaking = sneaking;
    fake.blocks.set(`${location.x},${location.y},${location.z}`, 'minecraft:air');
    fake.world.afterEvents.playerBreakBlock.fire({
      player: pat, dimension: pat.dimension, block: { location, dimension: pat.dimension },
      brokenBlockPermutation: { type: { id: 'minecraft:oak_log' } }, itemStackBeforeBreak: axe,
    });
  };
  const logsAbove = base => [1, 2, 3, 4, 5].filter(dy => fake.blocks.get(`${base.x},${base.y + dy},${base.z}`) === 'minecraft:oak_log').length;
  const dropped = () => fake.entities.filter(entity => entity.type === 'minecraft:item' && entity.item?.typeId === 'minecraft:oak_log').length;
  try {
    const tree = { x: Math.floor(pat.location.x) + 12, y: 70, z: Math.floor(pat.location.z) - 12 };
    plantOak(tree);
    const before = dropped();
    chop(tree, true);
    assert.equal(logsAbove(tree), 5, 'crouching chops just the one log');
    fake.blocks.set(`${tree.x},${tree.y},${tree.z}`, 'minecraft:oak_log');
    chop(tree);
    assert.equal(logsAbove(tree), 0, 'the whole tree came down');
    assert.equal(dropped() - before, 5, 'every log dropped where it stood');
    assert.equal(durability.damage, 5, 'a point of durability a log');
    assert.equal(fake.blocks.get(`${tree.x + 1},${tree.y + 5},${tree.z}`), 'minecraft:oak_leaves', 'the leaves decay by themselves');

    const lobby = { x: 30, y: 70, z: 30 };
    plantOak(lobby);
    chop(lobby);
    assert.equal(logsAbove(lobby), 5, 'never in the lobby square');

    // Book -> Lumberjack -> close.
    fake.formAnswers.push(hub('Lumberjack'), 'close');
    openBook(pat);
    await until(() => fake.shownForms.some(form => plain(form.title) === 'Lumberjack'));
    const page = fake.shownForms.findLast(form => plain(form.title) === 'Lumberjack');
    assert.ok(plain(page.parts.find(part => part.type === 'body').args[0]).includes('Crouch while you chop'));
  } finally {
    pat.isSneaking = false;
    pat.equipment.delete('Mainhand');
  }
});

test('the Trading Hall: the frame builds, the Exchange pays, a plot is bought, and a shop sells to another player', async () => {
  const key = ({ x, y, z }) => `${x},${y},${z}`;
  await until(() => fake.blocks.get('0,63,25') === 'minecraft:polished_andesite' && fake.signs.get(key({ ...plotBounds(31).signAt })));
  assert.match(fake.signs.get(key(plotBounds(0).signAt)).text, /Plot 1\nFor sale\n1000 coins/);
  assert.equal(fake.blocks.get(key({ x: plotBounds(0).min.x + 1, y: BUILD_MIN_Y, z: plotBounds(0).min.z + 1 })), undefined, 'nothing built inside a plot');

  // Book -> Trading Hall -> Travel.
  const home = { ...pat.location };
  pat.isOnGround = true;
  fake.formAnswers.push(hub('Trading Hall'), { selection: 0 });
  openBook(pat);
  await until(() => pat.messages.some(text => plain(text).includes('Welcome to the Trading Hall')));
  assert.ok(Math.abs(pat.location.z - 22.5) < 1 && Math.abs(pat.location.x - 0.5) < 1);

  // The Exchange counter: Sell -> cobblestone -> 5 lots.
  for (const slot of [31, 32, 33, 34, 35]) {
    pat.items[slot] = new fake.ItemStack('minecraft:cobblestone', 64);
  }
  pat.location = { x: 0.5, y: 64, z: 26.5 };
  fake.formAnswers.push({ selection: 0 }, { selection: 0 }, { formValues: [4] }, 'close');
  const counter = { player: pat, block: { location: { x: 0, y: 64, z: 28 }, dimension: pat.dimension, typeId: 'minecraft:barrel' }, blockFace: 'North', isFirstEvent: true, cancel: false };
  fake.world.beforeEvents.playerInteractWithBlock.fire(counter);
  assert.equal(counter.cancel, true, 'the counter is not a barrel to open');
  await until(() => pat.messages.some(text => plain(text).includes('Sold 320 Cobblestone for 10 coins')));
  assert.equal(carried(pat, 'minecraft:cobblestone'), 0);

  // Coins from the console, then Book -> Trading Hall -> (Return, Buy Plot 1) -> Buy.
  fake.system.sendScriptEvent('skyblock_economy:grant', 'Pat|1990');
  fake.system.sendScriptEvent('skyblock_economy:grant', 'Sam|100');
  await fake.advanceTicks(2);
  const plot = plotBounds(0);
  pat.location = { x: plot.min.x + 2.5, y: BUILD_MIN_Y, z: plot.min.z + 2.5 };
  fake.formAnswers.push(hub('Trading Hall'), { selection: 1 }, { selection: 0 }, 'close');
  openBook(pat);
  await until(() => pat.messages.some(text => plain(text).includes('Plot 1 is yours')));
  await until(() => /Plot 1\nPat/.test(fake.signs.get(key(plot.signAt))?.text ?? ''));

  // Only Pat builds on Pat's plot; nobody builds on the street.
  const inPlot = { x: plot.min.x + 4, y: BUILD_MIN_Y, z: plot.min.z + 4 };
  const samBreak = blockEvent(sam, inPlot);
  fake.world.beforeEvents.playerBreakBlock.fire(samBreak);
  assert.equal(samBreak.cancel, true);
  const patBreak = blockEvent(pat, inPlot);
  fake.world.beforeEvents.playerBreakBlock.fire(patBreak);
  assert.equal(patBreak.cancel, false);
  const street = blockEvent(pat, { x: plot.max.x + 1, y: BUILD_MIN_Y, z: plot.min.z });
  fake.world.beforeEvents.playerBreakBlock.fire(street);
  assert.equal(street.cancel, true);

  // A chest of bread with a frame and a sign; Pat crouches and taps it: 4 bread for 5 coins.
  const chest = { x: plot.min.x + 5, y: BUILD_MIN_Y, z: plot.min.z + 5 };
  const sign = { ...chest, y: chest.y + 1 };
  const frame = { ...chest, z: chest.z - 1 };
  fake.blocks.set(key(chest), 'minecraft:chest');
  fake.blocks.set(key(sign), 'minecraft:spruce_standing_sign');
  fake.blocks.set(key(frame), 'minecraft:frame');
  const stock = new Array(27).fill(undefined);
  stock[0] = new fake.ItemStack('minecraft:bread', 10);
  fake.blockInventories.set(key(chest), stock);
  const tap = (player, location, typeId) => {
    const event = { player, block: { location, dimension: player.dimension, typeId }, blockFace: 'Up', isFirstEvent: true, cancel: false };
    fake.world.beforeEvents.playerInteractWithBlock.fire(event);
    return event;
  };
  pat.isSneaking = true;
  fake.formAnswers.push({ formValues: [0, '4', 0, '5'] });
  assert.equal(tap(pat, chest, 'minecraft:chest').cancel, true);
  await until(() => pat.messages.some(text => plain(text).includes('Shop open: 4 Bread for 5 coins')));
  pat.isSneaking = false;
  assert.match(plain(fake.signs.get(key(sign)).text), /4 Bread\nfor 5 coins\n2 left/);

  // Sam can't open the frame, and tapping the chest buys instead of opening it.
  assert.equal(tap(sam, frame, 'minecraft:frame').cancel, true);
  const breadBefore = carried(sam, 'minecraft:bread');
  fake.formAnswers.push({ selection: 0 }, 'close');
  assert.equal(tap(sam, chest, 'minecraft:chest').cancel, true);
  await until(() => sam.messages.some(text => plain(text).includes('Bought 4 Bread for 5 coins')));
  assert.equal(carried(sam, 'minecraft:bread'), breadBefore + 4);
  assert.equal(stock[0].amount, 6);
  assert.ok(pat.messages.some(text => plain(text).includes('Sam bought 4 Bread for 5 coins')));
  assert.match(plain(fake.signs.get(key(sign)).text), /1 left/);

  // Back home the way Pat came.
  pat.location = { x: 0.5, y: 64, z: 22.5 };
  fake.formAnswers.push(hub('Trading Hall'), { selection: 0 });
  openBook(pat);
  await until(() => Math.abs(pat.location.x - home.x) < 1 && Math.abs(pat.location.z - home.z) < 1);
});

test('Hardcore players get hardcore hearts, Survival players never do, and a death turns them off', async () => {
  fake.formAnswers.push({ selection: 0 });
  commands.get('skyblock:hardcore')({ sourceEntity: pat });
  await until(() => pat.titles.some(title => title.text.startsWith(HEARTS_MARKER)));
  assert.ok(pat.titles.at(-1).text.includes('§9§n'));
  assert.equal(pat.titles.at(-1).options.fadeInDuration, 0);

  pat.health.currentValue = 7;
  pat.effects.add('poison');
  await until(() => pat.titles.at(-1).text.includes('§3§q'), 20);
  assert.ok(pat.titles.at(-1).text.includes('§0§p') && pat.titles.at(-1).text.includes('§4§e'));
  pat.effects.add('absorption');
  await until(() => pat.titles.at(-1).text === HEARTS_OFF, 20);
  pat.effects.clear();
  await until(() => pat.titles.at(-1).text.startsWith(HEARTS_MARKER), 20);

  // A Hardcore death with an instant respawn still turns the hearts off.
  fake.world.afterEvents.entityDie.fire({ deadEntity: pat, damageSource: { cause: 'void' } });
  fake.world.afterEvents.playerSpawn.fire({ player: pat, initialSpawn: false });
  await until(() => pat.titles.at(-1).text === HEARTS_OFF, 20);
  assert.deepEqual(sam.titles, [], 'Survival players never get the hidden title');
  const retiredIsland = blockEvent(sam, { x: pat.location.x, y: 64, z: pat.location.z });
  fake.world.beforeEvents.playerBreakBlock.fire(retiredIsland);
  assert.equal(retiredIsland.cancel, true, 'retired islands are locked for everyone');
});

test('a fresh run after a Hardcore death clears old waypoints and brings a new starter kit', async () => {
  const kits = () => pat.messages.filter(text => plain(text).includes('starter kit')).length;
  assert.equal(kits(), 1);
  fake.formAnswers.push({ selection: 0 });
  fake.world.afterEvents.playerSpawn.fire({ player: pat, initialSpawn: false });
  await until(() => pat.messages.some(text => plain(text).includes('old waypoint went with your old islands')));
  await until(() => kits() === 2);
  await until(() => !plain(pat.actionBar).includes('⚑'), 40);
});

test('a player travels to Expedition Island, opens a gate with challenges, and runs a dungeon', async () => {
  const on = cell => ({ x: cell.x + 0.5, y: cell.y + 1, z: cell.z + 0.5 });
  const near = (a, b) => Math.abs(a.x - b.x) < 0.01 && Math.abs(a.y - b.y) < 0.01 && Math.abs(a.z - b.z) < 0.01;
  sam.isOnGround = true;
  const home = { ...sam.location };
  // Book -> Expeditions -> Travel to Expedition Island.
  fake.formAnswers.push(hub('Expeditions'), { selection: 0 });
  openBook(sam);
  await until(() => sam.messages.some(text => plain(text).includes('Welcome to Expedition Island')));
  assert.ok(near(sam.location, ISLAND_ARRIVAL));
  const island = fake.world.getDimension().getBlock({ x: 0, y: 63, z: -48 });
  assert.equal(island?.typeId, 'minecraft:sea_lantern', 'the island was built at startup');
  // Only Expedition Island's signs (within its walls); home islands carry welcome signs of their own.
  const signed = [...fake.signs.entries()].filter(([at]) => {
    const [x, , z] = at.split(',').map(Number);
    return Math.abs(x) <= 30 && Math.abs(z + 48) <= 30;
  }).map(([, sign]) => sign);
  assert.equal(signed.length, 16, 'a sign over every gate');
  assert.ok(signed.some(sign => plain(sign.text).startsWith('Dungeon')) && signed.every(sign => sign.waxed));

  // The Dungeon gate is closed until the Settler challenges open.
  const pad = gateLayout('dungeon').pad[0];
  const gateForms = () => fake.shownForms.filter(form => form.player === 'Sam' && plain(form.title) === 'Dungeon');
  fake.formAnswers.push('close');
  sam.location = on(pad);
  await until(() => gateForms().length === 1);
  assert.match(plain(gateForms()[0].parts.find(part => part.type === 'body').args[0]), /closed for you/);
  const broken = blockEvent(sam, { x: pad.x, y: pad.y, z: pad.z });
  fake.world.beforeEvents.playerBreakBlock.fire(broken);
  assert.equal(broken.cancel, true, 'the island is locked');

  const sprout = challengesIn('sprout').map(entry => entry.id);
  fake.system.sendScriptEvent('gumdum_skyblock:challenge_fact', JSON.stringify({ playerId: sam.id, run: 1, completed: sprout, ranks: ['sprout'] }));
  sam.location = { ...ISLAND_ARRIVAL };
  await fake.advanceTicks(12);
  // Start Your Dungeon; when it is ready the gate asks again: Enter Your Dungeon, then the
  // warning about being bound to it, with Don't show this again turned on.
  fake.formAnswers.push({ selection: 0 }, { selection: 0 }, { formValues: [undefined, true] });
  sam.location = on(pad);
  await until(() => sam.messages.some(text => plain(text).includes('Your Dungeon is ready')), 6000);
  await until(() => instanceIndexAt(sam.location, 'minecraft:overworld') !== null);
  const warning = fake.shownForms.filter(form => form.player === 'Sam' && form.kind === 'modal').at(-1);
  assert.equal(plain(warning.title), 'Before You Go In');
  assert.match(plain(warning.parts.find(part => part.type === 'label').args[0]), /till death do you part in Hardcore/);
  const square = instanceIndexAt(sam.location, 'minecraft:overworld');
  const layout = blueprintFor('dungeon').layout(instanceCentre(square));
  assert.ok(near(sam.location, layout.arrival));
  assert.ok(fake.world.structureManager.placed.some(entry => /^gumdum_expeditions:spawner_(zombie|skeleton|spider)$/.test(entry.id)), 'a monster spawner in the dungeon');
  assert.equal(fake.world.getDimension().getBlock({ x: layout.arrival.x, y: layout.arrival.y - 1, z: layout.arrival.z })?.typeId, 'minecraft:bedrock', 'the ground is bedrock');
  assert.equal(fake.world.getDimension().getBlock(layout.exitPad[0])?.typeId, 'minecraft:lodestone');
  const mined = blockEvent(sam, layout.exitPad[0]);
  fake.world.beforeEvents.playerBreakBlock.fire(mined);
  assert.equal(mined.cancel, true, 'the exit lodestones cannot be mined');

  // A wild cow appearing in the dungeon is removed; the dungeon's own tagged zombie is not.
  const mob = (typeId, families, tags = []) => ({
    isValid: true, typeId, location: { ...layout.arrival }, dimension: { id: 'minecraft:overworld' }, removed: false,
    getComponent: name => (name === 'minecraft:type_family' ? { hasTypeFamily: family => families.includes(family) } : undefined),
    hasTag: tag => tags.includes(tag),
    remove() { this.removed = true; },
  });
  const cow = mob('minecraft:cow', ['cow', 'mob']);
  const zombie = mob('minecraft:zombie', ['zombie', 'monster', 'mob'], ['gsb_expedition_mob']);
  const stand = mob('minecraft:armor_stand', ['armor_stand', 'inanimate', 'mob']);
  for (const entity of [cow, zombie, stand]) {
    fake.world.afterEvents.entitySpawn.fire({ entity, cause: 'Spawned' });
  }
  assert.deepEqual([cow.removed, zombie.removed, stand.removed], [true, false, false]);

  // The exit pad asks; Leave puts Sam back in front of the gate.
  fake.formAnswers.push({ selection: 0 });
  sam.location = on(layout.exitPad[1]);
  await until(() => near(sam.location, gateLayout('dungeon').returnSpot));
  // Sam's Dungeon is kept: the gate offers the same copy again, with no warning this time.
  const modals = fake.shownForms.filter(form => form.kind === 'modal').length;
  fake.formAnswers.push({ selection: 0 });
  sam.location = on(pad);
  await until(() => instanceIndexAt(sam.location, 'minecraft:overworld') === square);
  assert.equal(fake.shownForms.filter(form => form.kind === 'modal').length, modals, 'no warning once turned off');
  assert.match(plain(gateForms().at(-1).parts.find(part => part.type === 'body').args[0]), /bound to Your Dungeon/);
  fake.formAnswers.push({ selection: 0 });
  sam.location = on(layout.exitPad[1]);
  await until(() => near(sam.location, gateLayout('dungeon').returnSpot));
  // Return takes Sam home.
  fake.formAnswers.push(hub('Expeditions'), { selection: 0 });
  openBook(sam);
  await until(() => near(sam.location, home));
  sam.isOnGround = false;
});

test('no way into a copy but its gate: no fire, portals taken out, strangers sent back', async () => {
  const near = (a, b) => Math.abs(a.x - b.x) < 0.01 && Math.abs(a.y - b.y) < 0.01 && Math.abs(a.z - b.z) < 0.01;
  // Sam's dungeon from the test before; Pat is not on Sam's team.
  const spawner = fake.world.structureManager.placed.find(entry => /spawner_/.test(entry.id));
  const square = instanceIndexAt(spawner.location, 'minecraft:overworld');
  const layout = blueprintFor('dungeon').layout(instanceCentre(square));
  const inside = { x: layout.arrival.x + 0.5, y: layout.arrival.y, z: layout.arrival.z + 0.5 };
  // Flint and steel on any block in the square is refused.
  const lit = { ...blockEvent(pat, { x: layout.arrival.x, y: layout.arrival.y - 1, z: layout.arrival.z }), itemStack: { typeId: 'minecraft:flint_and_steel' } };
  fake.world.beforeEvents.playerInteractWithBlock.fire(lit);
  assert.equal(lit.cancel, true, 'no fire in an expedition');
  await until(() => pat.messages.some(text => plain(text).includes('Fire cannot be lit in an expedition')));
  // Pat comes out of the Nether into Sam's dungeon: the portal Bedrock made goes, and so does Pat.
  const portal = { x: layout.arrival.x + 3, y: layout.arrival.y + 1, z: layout.arrival.z };
  fake.world.getDimension().setBlockType(portal, 'minecraft:nether_portal');
  fake.world.getDimension().setBlockType({ ...portal, y: portal.y - 1 }, 'minecraft:obsidian');
  pat.location = { ...inside };
  fake.world.afterEvents.playerDimensionChange.fire({
    player: pat, fromDimension: { id: 'minecraft:nether' }, fromLocation: { x: 0, y: 64, z: -25000 }, toDimension: { id: 'minecraft:overworld' }, toLocation: { ...inside },
  });
  await until(() => near(pat.location, gateLayout('dungeon').returnSpot), 3000);
  assert.match(plain(pat.messages.at(-1)), /entered by their gates/);
  assert.equal(fake.world.getDimension().getBlock(portal)?.typeId, 'minecraft:air', 'the portal is out');
  assert.equal(fake.world.getDimension().getBlock({ ...portal, y: portal.y - 1 })?.typeId, 'minecraft:obsidian', 'its frame stays');
  // A wandering trader and its llama that turn up beside someone in a copy are sent off; a cow
  // that was already there is not a visitor.
  const dimension = fake.world.getDimension();
  dimension.spawnEntity('minecraft:wandering_trader', { x: inside.x + 4, y: inside.y, z: inside.z });
  dimension.spawnEntity('minecraft:trader_llama', { x: inside.x + 5, y: inside.y, z: inside.z });
  dimension.spawnEntity('minecraft:cow', { x: inside.x + 6, y: inside.y, z: inside.z });
  const visitors = () => dimension.getEntities({ location: inside, maxDistance: 20 }).filter(entity => /trader/.test(entity.typeId));
  assert.equal(visitors().length, 2);
  pat.location = { ...inside };
  await until(() => visitors().length === 0, 3000);
  assert.equal(dimension.getEntities({ type: 'minecraft:cow', location: inside, maxDistance: 20 }).length, 1, 'the cow stays');
  dimension.getEntities({ type: 'minecraft:cow', location: inside, maxDistance: 20 }).forEach(entity => entity.remove());
  await until(() => near(pat.location, gateLayout('dungeon').returnSpot), 3000);
});

test('the village: two villagers on the exit pad go to Sam\'s spawn point, paid for in full', async () => {
  const on = cell => ({ x: cell.x + 0.5, y: cell.y + 1, z: cell.z + 0.5 });
  const near = (a, b) => Math.abs(a.x - b.x) < 0.01 && Math.abs(a.y - b.y) < 0.01 && Math.abs(a.z - b.z) < 0.01;
  sam.isOnGround = true;
  const home = { ...sam.location };
  const ranked = [...challengesIn('sprout'), ...challengesIn('settler')].map(entry => entry.id);
  fake.system.sendScriptEvent('gumdum_skyblock:challenge_fact', JSON.stringify({ playerId: sam.id, run: 1, completed: ranked, ranks: ['sprout', 'settler'] }));
  fake.formAnswers.push(hub('Expeditions'), { selection: 0 });
  openBook(sam);
  await until(() => near(sam.location, ISLAND_ARRIVAL));
  // Start Your Village, then Enter it (Sam turned the warning off in the dungeon).
  fake.formAnswers.push({ selection: 0 }, { selection: 0 });
  sam.location = on(gateLayout('village').pad[0]);
  await until(() => sam.messages.some(text => plain(text).includes('Your Village is ready')), 6000);
  await until(() => instanceIndexAt(sam.location, 'minecraft:overworld') !== null);
  const square = instanceIndexAt(sam.location, 'minecraft:overworld');
  const layout = blueprintFor('village').layout(instanceCentre(square));
  const villagersIn = () => fake.entities.filter(entity => entity.type === 'minecraft:villager_v2' && instanceIndexAt(entity.location, 'minecraft:overworld') === square);
  assert.equal(villagersIn().length, 9, 'nine villagers live there');
  assert.ok(villagersIn().every(entity => entity.tags.has('gsb_expedition_mob')));
  assert.deepEqual(villagersIn().map(entity => [entity.options.spawnEvent, entity.events[0]]).slice(0, 2), [['minecraft:spawn_from_village', 'minecraft:become_librarian'], ['minecraft:spawn_from_village', 'minecraft:become_weaponsmith']], 'unemployed, then given the building\'s job: the library and the smithy first');

  // Two villagers walk onto the pad; Sam has the price and steps on.
  const pad = layout.exitPad[1];
  const walkers = villagersIn().slice(0, 2);
  walkers.forEach((entity, index) => { entity.location = { x: pad.x + 0.5 - index, y: pad.y + 1, z: pad.z + 0.5 }; });
  const bag = sam.getComponent('minecraft:inventory').container;
  bag.addItem(new fake.ItemStack('minecraft:emerald', 64));
  bag.addItem(new fake.ItemStack('minecraft:emerald', 64));
  bag.addItem(new fake.ItemStack('minecraft:diamond', 3));
  sam.level = 25;
  const exitForms = () => fake.shownForms.filter(form => form.player === 'Sam' && plain(form.title) === 'Leave the Village');
  fake.formAnswers.push({ selection: 0 });
  sam.location = on(layout.exitPad[0]);
  await until(() => sam.messages.some(text => plain(text).includes('villagers are at your spawn point')), 4000);
  assert.match(plain(exitForms().at(-1).parts.find(part => part.type === 'body').args[0]), /both villagers on the exit pad to your spawn point for 128 emeralds, 2 diamonds, and 20 levels/);
  const spawn = sam.getSpawnPoint();
  for (const entity of walkers) {
    assert.ok(near(entity.location, { x: spawn.x + 0.5, y: spawn.y + 0.6, z: spawn.z + 0.5 }), 'at Sam\'s spawn point');
    assert.equal(entity.tags.has('gsb_expedition_mob'), false, 'an ordinary villager now');
  }
  const count = item => Array.from({ length: bag.size }, (_, slot) => bag.getItem(slot)).filter(stack => stack?.typeId === item).reduce((sum, stack) => sum + stack.amount, 0);
  assert.deepEqual([count('minecraft:emerald'), count('minecraft:diamond'), sam.level], [0, 1, 5], 'paid 128 emeralds, 2 diamonds, and 20 levels');
  assert.equal(villagersIn().length, 7);

  // Trampled farmland (dirt nobody placed) cannot be dug up.
  const field = { x: instanceCentre(square).x - 12 + 1, y: 63, z: instanceCentre(square).z - 22 };
  const dig = { ...blockEvent(sam, field), block: { location: field, dimension: { id: 'minecraft:overworld' }, typeId: 'minecraft:dirt' } };
  fake.world.beforeEvents.playerBreakBlock.fire(dig);
  assert.equal(dig.cancel, true, 'no dirt mine');

  // Off the pad and on again: no villagers now, so Leave is first.
  sam.location = on(layout.arrival);
  await fake.advanceTicks(12);
  fake.formAnswers.push({ selection: 0 });
  sam.location = on(layout.exitPad[1]);
  await until(() => near(sam.location, gateLayout('village').returnSpot));
  fake.formAnswers.push(hub('Expeditions'), { selection: 0 });
  openBook(sam);
  await until(() => near(sam.location, home));
  sam.isOnGround = false;
});

test('an operator test copy of the pillager outpost brings the real outpost, its captain, allay, golem, and loot', async () => {
  const persistent = type => fake.entities.find(entity => entity.type === type && entity.options?.initialPersistence === true);
  fake.system.sendScriptEvent('skyblock_expeditions:test', 'pillager_outpost');
  await until(() => persistent('minecraft:pillager'), 6000);
  const captain = persistent('minecraft:pillager');
  assert.equal(captain.options.spawnEvent, 'minecraft:spawn_as_illager_captain');
  const allay = persistent('minecraft:allay');
  assert.ok(captain.tags.has('gsb_expedition_mob') && allay?.tags.has('gsb_expedition_mob'), 'its own mobs are tagged, so the no-wild-mobs check keeps them');
  const square = instanceIndexAt(captain.location, 'minecraft:overworld');
  const centre = instanceCentre(square);
  assert.equal(captain.location.y, 64 + 32, 'the captain waits on the top floor');
  assert.ok(persistent('minecraft:iron_golem')?.tags.has('gsb_expedition_mob'), 'the iron golem in its cage');
  assert.ok(fake.commands.some(command => command.includes('loot "chests/pillager_outpost"')));
  const placed = fake.world.structureManager.placed.find(entry => entry.id === 'gumdum_expeditions:capture_pillager_outpost');
  assert.deepEqual(placed?.location, { x: centre.x - 20, y: 59, z: centre.z - 19 }, 'the real outpost, read from the game');
  fake.system.sendScriptEvent('skyblock_expeditions:end', '');
  await fake.advanceTicks(2);
});

test('achievements: the first visit, a sapling falling on a team island, a Gold for everyone, and the page', async () => {
  const said = player => player.messages.map(plain);
  const overworld = { id: 'minecraft:overworld' };
  assert.ok(said(pat).some(text => text.includes('Achievement earned: Taking Inventory')), 'every player gets it on their first visit');
  assert.ok(said(pat).some(text => text.includes('Achievement earned: Into the Void')), "Pat's Hardcore fall into the void");
  assert.ok(sam.xp >= 10, 'its XP is paid as experience points');

  // A sapling drops on Sam's own island: Sam's achievement, and nobody else's.
  const home = { ...sam.location };
  const drop = itemId => fake.world.afterEvents.entitySpawn.fire({
    cause: 'Spawned',
    entity: { typeId: 'minecraft:item', isValid: true, location: home, dimension: overworld, getComponent: () => ({ itemStack: { typeId: itemId } }) },
  });
  drop('minecraft:dirt');
  assert.ok(!said(sam).some(text => text.includes('Something to Grow On')), 'dirt is not a sapling');
  const xpBefore = sam.xp;
  drop('minecraft:birch_sapling');
  drop('minecraft:oak_sapling');
  assert.equal(said(sam).filter(text => text.includes('Achievement earned: Something to Grow On')).length, 1, 'once');
  assert.equal(sam.xp, xpBefore + 10);

  // A Gold medal is announced to everyone.
  const chatBefore = fake.chat.length;
  fake.world.afterEvents.entityDie.fire({
    deadEntity: { typeId: 'minecraft:elder_guardian', location: { ...home, x: home.x + 3 }, getComponent: () => undefined },
    damageSource: { cause: 'entityAttack', damagingEntity: sam },
  });
  assert.ok(fake.chat.slice(chatBefore).some(text => plain(text).includes('Sam earned the Gold achievement The Deep End')));

  // A player sending a fact by hand is ignored.
  sam.runCommand('scriptevent gumdum_skyblock:generator_fact {"playerId":"-2","run":1,"event":"tier","tier":5}');
  await fake.advanceTicks(2);
  assert.ok(!said(sam).some(text => text.includes('Gem Generator')));

  // Realm Book -> Achievements -> Skyblock: the earned ones first, with their medals.
  fake.formAnswers.push(hub('Achievements'), { selection: 0 }, 'close');
  openBook(sam);
  await until(() => fake.shownForms.some(form => plain(form.title) === 'Skyblock'));
  const page = fake.shownForms.findLast(form => plain(form.title) === 'Achievements');
  const summary = plain(page.parts.find(part => part.type === 'body').args[0]);
  assert.match(summary, /Earned  \d+\/106  Gold  1/);
  const skyblock = plain(fake.shownForms.findLast(form => plain(form.title) === 'Skyblock').parts.find(part => part.type === 'body').args[0]);
  assert.match(skyblock, /\+ Something to Grow On  Bronze/);
  assert.match(skyblock, /- Breaking New Ground  Silver \+25 XP/);
  assert.match(skyblock, /- \?\?\?  Bronze/, 'Clean Slate is still a secret for Sam');
});

test('score sheets: as a player leaves, every add-on reports its part for the website', async () => {
  // A worn, enchanted, renamed helmet: the sheet keeps its standard name, never the anvil name.
  const helmet = Object.assign(new fake.ItemStack('minecraft:iron_helmet', 1), {
    nameTag: 'Lucky Hat',
    getComponent: name => ({
      'minecraft:enchantable': { getEnchantments: () => [{ type: { id: 'protection' }, level: 2 }, { type: { id: 'binding' }, level: 1 }] },
      'minecraft:durability': { damage: 15, maxDurability: 165 },
    })[name],
  });
  sam.equipment.set('Head', helmet);
  sam.level = 7;
  const lines = [];
  console.log = (...args) => lines.push(args.join(' '));
  fake.world.beforeEvents.playerLeave.fire({ player: sam });
  fake.world.afterEvents.playerLeave.fire({ playerId: sam.id, playerName: sam.name });
  await fake.advanceTicks(2);
  console.log = () => {};
  const parts = {};
  for (const line of lines.filter(text => text.startsWith('GUMDUM_SKYBLOCK_REPORT v=1 '))) {
    const report = JSON.parse(line.slice('GUMDUM_SKYBLOCK_REPORT v=1 '.length));
    if (report.event === 'sheet' && report.id === sam.id) {
      parts[report.part] = report;
    }
  }
  assert.deepEqual(Object.keys(parts).sort(), ['achievements', 'challenges', 'generator', 'main', 'team']);
  const { main, challenges, achievements, generator, team } = parts;
  assert.equal(main.name, 'Sam');
  assert.equal(main.hidden, false);
  assert.equal(main.seen_now, true);
  assert.equal(main.xp_level, 7);
  assert.ok(['survival', 'hardcore'].includes(main.mode));
  assert.ok(main.runs >= 1 && main.played_days >= 1);
  assert.deepEqual(main.milestones.total, 33);
  assert.deepEqual(main.islands.total, 25);
  assert.ok(main.last_seen_at > 0, 'leaving saves when Sam was last here');
  assert.deepEqual(main.gear.head, {
    id: 'minecraft:iron_helmet', name: 'Iron Helmet', count: 1,
    enchantments: [{ name: 'Protection', level: 2 }, { name: 'Curse of Binding', level: 1 }],
    durability: { remaining: 150, max: 165 },
  });
  assert.ok(!JSON.stringify(main).includes('Lucky Hat'));
  assert.equal(challenges.challenges.total, 31);
  assert.ok(challenges.rank.tier >= 0 && challenges.daily_streak >= 0);
  assert.equal(achievements.achievements.total, achievements.achievements.skyblock.total + achievements.achievements.minecraft.total);
  assert.ok(achievements.achievements.earned > 0 && achievements.achievements.latest.length > 0);
  assert.equal(achievements.expeditions.total, 16);
  assert.deepEqual(generator.base, { tier: 1, name: 'Pebble' });
  assert.equal(team.team.owner_id, pat.id);
  assert.equal(team.team.role, 'member');
  assert.equal(team.team.size, 2);
});

test.after(() => {
  console.log = realLog;
  console.warn = realWarn;
  // The build worker pausing Pat's retired archipelago after the Hardcore death is expected.
  const unexpected = warnings.filter(text => !text.includes('archipelago retired'));
  if (unexpected.length) {
    realLog(`warnings during scenario:\n${unexpected.join('\n')}`);
  }
});
