// Runs the real composition root against a fake Bedrock and plays a player's whole journey:
// join, Realm Book, mode choice, home build and teleport, settings, Hardcore, death, restart.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./test-support/fake-loader.mjs', import.meta.url);

const fake = await import('@minecraft/server');
const { GO_HOME_ROUTE } = await import('../../application/ports/skyblock-companion-contract.js');
const reportLines = [];
const realLog = console.log;
const realWarn = console.warn;
const warnings = [];
console.log = (...args) => {
  const line = args.join(' ');
  if (line.startsWith('GUMDUM_SKYBLOCK_REPORT')) {
    reportLines.push(JSON.parse(line.slice(line.indexOf('{'))));
  }
};
console.warn = (...args) => warnings.push(args.join(' '));
await import('./main.js');

const registeredCommands = new Map();
fake.system.beforeEvents.startup.fire({
  customCommandRegistry: { registerCommand: (definition, callback) => registeredCommands.set(definition.name, callback) },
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

const distanceFromLobby = player => Math.hypot(player.location.x, player.location.z);

test('startup builds the lobby pad, keeps it loaded, and sets the world spawn', async () => {
  await until(() => fake.blocks.get('0,63,0') === 'minecraft:grass_block');
  assert.equal(fake.blocks.get('3,63,-3'), 'minecraft:stone');
  assert.equal(fake.blocks.get('-3,63,3'), 'minecraft:stone');
  assert.ok(fake.commands.includes('tickingarea add -16 0 -16 15 0 15 skyblock_spawn'));
  assert.deepEqual(fake.world.defaultSpawn, { x: 0, y: 64, z: 0 });
  assert.equal(fake.world.gameRules.spawnRadius, 0, 'first spawns land on the pad');
});

test('a first join ends with the player home on a finished archipelago', async () => {
  const player = fake.createPlayer('-111', 'Pat');
  fake.players.push(player);
  fake.formAnswers.push({ selection: 0 }); // welcome: Survival
  fake.world.afterEvents.playerSpawn.fire({ player, initialSpawn: true });

  await until(() => player.items.some(item => item?.typeId?.startsWith('gumdum:realm_book')));
  await until(() => distanceFromLobby(player) > 500);
  assert.ok(fake.shownForms.some(form => form.title.includes('Welcome to Gumdum Skyblock')));
  assert.ok(player.messages.some(text => text.includes('Welcome home')));
  assert.ok(player.spawnPoint && Math.hypot(player.spawnPoint.x, player.spawnPoint.z) > 500, 'spawn point moved home');
  assert.deepEqual(reportLines[0], { event: 'run_start', name: 'Pat', mode: 'survival', run: 1 });
  assert.deepEqual(player.items.filter(item => item?.typeId?.startsWith('gumdum:realm_book')).map(item => item.typeId), ['gumdum:realm_book_survival'], 'one green Survival book');

  await until(() => player.messages.some(text => text.includes('biome islands are ready')), 6000);
  const placed = new Set(fake.blocks.values());
  for (const block of ['minecraft:lava', 'minecraft:water', 'minecraft:iron_ore', 'minecraft:reeds', 'minecraft:cherry_leaves']) {
    assert.ok(placed.has(block), `${block} was placed`);
  }
  assert.ok(fake.entities.some(entity => entity.type === 'minecraft:mooshroom'));
  assert.ok(fake.commands.some(command => command.startsWith('tickingarea add')));
  assert.equal(fake.commands.at(-1), 'tickingarea remove skyblock_build', 'build area released at the end');
  assert.ok(player.actionBar.includes('XYZ') && player.actionBar.includes('Island Day'), player.actionBar);
});

test('the Realm Book opens Skyblock and saves display settings', async () => {
  const player = fake.players[0];
  const book = player.items.find(item => item?.typeId?.startsWith('gumdum:realm_book'));
  fake.formAnswers.push({ selection: 0 }, { selection: 0 }, { formValues: [undefined, undefined, false, true, true, undefined, 1, 1, 0] }, 'close');
  fake.world.afterEvents.itemUse.fire({ itemStack: book, source: player });
  await until(() => player.messages.some(text => text.includes('Display settings saved')));
  const hub = fake.shownForms.find(form => form.title.includes('Gumdum Realm Book'));
  assert.ok(hub.parts.some(part => part.type === 'button' && part.args[0].includes('Skyblock')));
  await fake.advanceTicks(25);
  const plain = player.actionBar.replace(/§./g, '');
  assert.ok(!plain.includes('XYZ'), plain);
  assert.ok(plain.includes('Island Day 1') && plain.includes('World Overworld'), plain);
  assert.ok(plain.includes('\n'), 'stacked layout');
  assert.ok(player.actionBar.startsWith('§b'), 'aqua colour theme');
});

test('Go Home lives in Visit Islands now: the Skyblock page has none, and My Island sends a Survival player home', async () => {
  const player = fake.players[0];
  const skyblockPage = fake.shownForms.find(form => form.title.includes('Gumdum Skyblock') && !form.title.includes('Welcome'));
  assert.ok(skyblockPage, 'the Skyblock page was shown');
  assert.ok(!JSON.stringify(skyblockPage.parts).includes('Go Home'), 'no Go Home button on the Skyblock page (Gumdum, 2026-12-07)');

  // The new home island got its welcome sign, written and waxed, and beside it the starter chest
  // with a bucket of lava and a block of ice (Gumdum, 2026-12-07), turned to face the spawn.
  const texts = [...fake.signs.values()].filter(sign => sign.waxed).map(sign => sign.text);
  assert.ok(texts.some(text => text.includes('Gumdum.com')), texts.join(' | '));
  assert.ok(!texts.some(text => text.includes('bridge out to')), 'the old second sign is gone');
  const chests = [...fake.blockStates.entries()].filter(([key]) => fake.blocks.get(key) === 'minecraft:chest');
  assert.equal(chests.length, 1, 'one starter chest');
  const [[chestKey, chestStates]] = chests;
  assert.ok(['north', 'south', 'east', 'west'].includes(chestStates['minecraft:cardinal_direction']));
  const [cx, cy, cz] = chestKey.split(',');
  assert.ok(fake.commands.includes(`replaceitem block ${cx} ${cy} ${cz} slot.container 0 minecraft:lava_bucket 1`), 'a bucket of lava');
  assert.ok(fake.commands.includes(`replaceitem block ${cx} ${cy} ${cz} slot.container 1 minecraft:ice 1`), 'a block of ice');

  player.location = { x: 0.5, y: 64, z: 0.5 };
  // Only the player themself can ask; a script or console event without a player does nothing.
  fake.system.afterEvents.scriptEventReceive.fire({ id: GO_HOME_ROUTE, message: 'home', sourceType: 'Server' });
  await fake.advanceTicks(2);
  assert.ok(distanceFromLobby(player) < 2, 'not moved without a player');
  fake.system.afterEvents.scriptEventReceive.fire({ id: GO_HOME_ROUTE, message: 'home', sourceType: 'Entity', sourceEntity: player });
  await fake.advanceTicks(2);
  assert.ok(distanceFromLobby(player) > 500, 'home again');
  assert.ok(player.messages.at(-1).includes('Home sweet home'));
});

test('Go Home and respawns never land in a cobblestone generator: the bedrock pad, or the nearest safe spot', async () => {
  // Gumdum, 2026-12-10: "When I use the 'Go Home' button I warp into my cobblestone generator and
  // am fried with lava."
  const player = fake.players[0];
  const { x, y, z } = player.spawnPoint;
  const pad = `${x},${y - 1},${z}`;
  assert.equal(fake.blocks.get(pad), 'minecraft:bedrock', 'the new home island has its bedrock pad, and the respawn point is on it');
  assert.ok(player.messages.some(text => text.includes('home pad')), 'the player was told about it');
  assert.deepEqual(player.location, { x: x + 0.5, y, z: z + 0.5 }, 'My Island landed on the pad');

  // A generator built over the pad: lava where the feet go, cobblestone and water round it.
  fake.blocks.set(`${x},${y},${z}`, 'minecraft:lava');
  fake.blocks.set(`${x + 1},${y},${z}`, 'minecraft:cobblestone');
  fake.blocks.set(`${x - 1},${y},${z}`, 'minecraft:water');
  const inLava = () => /lava/.test(fake.blocks.get(`${Math.floor(player.location.x)},${Math.floor(player.location.y)},${Math.floor(player.location.z)}`) ?? '');
  player.location = { x: 0.5, y: 64, z: 0.5 };
  fake.system.afterEvents.scriptEventReceive.fire({ id: GO_HOME_ROUTE, message: 'home', sourceType: 'Entity', sourceEntity: player });
  await fake.advanceTicks(2);
  assert.ok(distanceFromLobby(player) > 500, 'still taken home');
  assert.ok(!inLava(), 'not into the lava');
  assert.ok(Math.hypot(player.location.x - (x + 0.5), player.location.z - (z + 0.5)) <= 6, 'right beside the pad');
  assert.ok(player.messages.at(-1).includes('covered or has lava'), player.messages.at(-1));

  // A respawn on the covered pad is moved the same way.
  player.location = { x: x + 0.5, y, z: z + 0.5 };
  fake.world.afterEvents.playerSpawn.fire({ player, initialSpawn: false });
  await fake.advanceTicks(2);
  assert.ok(!inLava(), 'moved off the lava');
  assert.ok(player.messages.at(-1).includes('respawn point was not safe'), player.messages.at(-1));

  // Died far from home: on the throwaway server the respawn came before the chunks there had
  // loaded, and the player burned. The rescue waits for them, then moves the player.
  const overworld = fake.world.getDimension('minecraft:overworld');
  const loaded = overworld.isChunkLoaded;
  overworld.isChunkLoaded = () => false;
  player.location = { x: x + 0.5, y, z: z + 0.5 };
  const told = player.messages.length;
  fake.world.afterEvents.playerSpawn.fire({ player, initialSpawn: false });
  await fake.advanceTicks(5);
  assert.ok(inLava(), 'nothing can be read yet, so the player has not been moved');
  overworld.isChunkLoaded = loaded;
  await fake.advanceTicks(3);
  assert.ok(!inLava(), 'moved off the lava once the chunks loaded');
  assert.ok(player.messages.slice(told).some(text => text.includes('respawn point was not safe')), player.messages.slice(told).join(' | '));

  for (const key of [`${x},${y},${z}`, `${x + 1},${y},${z}`, `${x - 1},${y},${z}`]) {
    fake.blocks.delete(key);
  }
  player.location = { x: x + 0.5, y, z: z + 0.5 };
});

test('going Hardcore is one-way, marked, and a Hardcore death sends the player to a new run', async () => {
  const player = fake.players[0];
  fake.formAnswers.push({ selection: 0 });
  registeredCommands.get('skyblock:hardcore')({ sourceEntity: player });
  await until(() => fake.world.getPlayers()[0].nameTag.includes('☠'));
  assert.ok(reportLines.some(event => event.event === 'mode' && event.mode === 'hardcore'));

  registeredCommands.get('skyblock:home')({ sourceEntity: player });
  await fake.advanceTicks(2);
  assert.ok(player.messages.at(-1).includes('find their own way home'));

  fake.world.afterEvents.entityDie.fire({ deadEntity: player, damageSource: { cause: 'void' } });
  await fake.advanceTicks(2);
  const death = reportLines.find(event => event.event === 'death');
  assert.equal(death.outcome, 'retire_and_restart');
  assert.equal(death.cause, 'void');
  assert.ok(fake.chat.some(text => text.includes("Hardcore run ended")));
  assert.ok(Math.hypot(player.spawnPoint.x, player.spawnPoint.z) < 2, 'respawns in the lobby');

  assert.ok(player.messages.some(text => text.includes('View my old islands') && text.includes('Crouch twice quickly')), 'told how to view and reopen the book');

  // View-only: the welcome offers a look round the old islands, flying as a spectator.
  const oldHome = { ...player.spawnPoint };
  player.location = { x: 0.5, y: 64, z: 0.5 };
  const formsBefore = fake.shownForms.length;
  fake.formAnswers.push({ selection: 2 }); // welcome: View my old islands
  fake.world.afterEvents.playerSpawn.fire({ player, initialSpawn: false });
  await until(() => player.gameMode === 'Spectator');
  const welcome = fake.shownForms.slice(formsBefore).find(form => form.title.includes('Welcome to Gumdum Skyblock'));
  assert.ok(JSON.stringify(welcome.parts).includes('View my old islands'));
  assert.ok(distanceFromLobby(player) > 500, 'over the old islands');
  assert.ok(player.messages.at(-1).includes('Crouch twice quickly'));
  assert.ok(player.actionBar.includes('Crouch twice'));
  // Logging back in while viewing tells them again.
  player.messages.length = 0;
  fake.world.afterEvents.playerSpawn.fire({ player, initialSpawn: true });
  await until(() => player.messages.some(text => text.includes('Still looking round') && text.includes('Crouch twice quickly')), 6000);
  const viewingAt = { ...player.location };

  // Flying off to someone else's square brings them back.
  player.location = { x: viewingAt.x + 5000, y: 80, z: viewingAt.z };
  await until(() => Math.hypot(player.location.x - viewingAt.x, player.location.z - viewingAt.z) < 1, 60);
  assert.ok(player.messages.at(-1).includes('only look round your own old islands'));

  // Crouching twice quickly opens the Realm Book; Skyblock, then Survival, starts the new run.
  const booksBefore = fake.shownForms.filter(form => form.title.includes('Gumdum Realm Book')).length;
  fake.formAnswers.push({ selection: 0 }, { selection: 0 }); // the book: Skyblock; the welcome: Survival
  for (const sneaking of [true, false, true, false]) {
    player.isSneaking = sneaking;
    await fake.advanceTicks(2);
  }
  await until(() => reportLines.filter(event => event.event === 'run_start').length === 2);
  assert.equal(fake.shownForms.filter(form => form.title.includes('Gumdum Realm Book')).length, booksBefore + 1, 'the book opened once');
  assert.equal(player.gameMode, 'Survival', 'playing again');
  void oldHome;
  assert.equal(reportLines.filter(event => event.event === 'run_start')[1].run, 2);
  await until(() => distanceFromLobby(player) > 500);
  assert.ok(!player.nameTag.includes('☠'), 'survival again on the new run');
});

test('Start Over takes two confirmations, empties the player, starts a new run, and has no waiting time', async () => {
  const player = fake.players[0];
  const oldHome = { ...player.spawnPoint };
  player.items[5] = new fake.ItemStack('minecraft:diamond', 3);
  player.equipment.set('Head', new fake.ItemStack('minecraft:iron_helmet'));
  player.level = 12;
  player.enderChest[4] = new fake.ItemStack('minecraft:emerald', 5);
  const book = player.items.find(item => item?.typeId?.startsWith('gumdum:realm_book'));

  // Hub -> Skyblock -> Start Over -> Continue -> Start Over now -> welcome: Survival.
  const pages = () => fake.shownForms.filter(form => form.title === '§l§2Gumdum Skyblock');
  const page = () => pages().at(-1);
  const seen = pages().length;
  fake.formAnswers.push({ selection: 0 }, 'close');
  fake.world.afterEvents.itemUse.fire({ itemStack: book, source: player });
  await until(() => pages().length > seen);
  const buttons = page().parts.filter(part => part.type === 'button').map(part => part.args[0]);
  const startOver = buttons.findIndex(label => label.includes('Start Over'));
  assert.ok(startOver >= 0, buttons.join(' | '));

  // Backing out at the second confirmation changes nothing.
  fake.formAnswers.push({ selection: 0 }, { selection: startOver }, { selection: 0 }, { selection: 1 }, 'close');
  fake.world.afterEvents.itemUse.fire({ itemStack: book, source: player });
  await until(() => fake.shownForms.some(form => form.title.includes('Are you sure')));
  await fake.advanceTicks(4);
  assert.ok(!reportLines.some(event => event.event === 'start_over'));
  assert.equal(player.items[5]?.typeId, 'minecraft:diamond');

  fake.formAnswers.push({ selection: 0 }, { selection: startOver }, { selection: 0 }, { selection: 0 }, { selection: 0 });
  fake.world.afterEvents.itemUse.fire({ itemStack: book, source: player });
  await until(() => reportLines.some(event => event.event === 'start_over'));
  assert.equal(player.items[5], undefined, 'inventory emptied');
  assert.ok(player.items.some(item => item?.typeId?.startsWith('gumdum:realm_book')), 'the Realm Book comes back');
  assert.equal(player.equipment.size, 0, 'armour removed');
  assert.equal(player.level, 0, 'experience reset');
  assert.equal(player.enderChest[4], undefined, 'ender chest emptied');
  assert.ok(fake.chat.some(text => text.includes('is starting over')));

  await until(() => reportLines.filter(event => event.event === 'run_start').length === 3);
  await until(() => distanceFromLobby(player) > 500);
  assert.ok(Math.hypot(player.spawnPoint.x - oldHome.x, player.spawnPoint.z - oldHome.z) > 500, 'a brand-new slot');

  // There is no waiting time: straight away the button asks again (here the player keeps the islands).
  const asked = () => fake.shownForms.filter(form => form.title.includes('Start Over?')).length;
  const askedBefore = asked();
  fake.formAnswers.push({ selection: 0 }, { selection: startOver }, { selection: 1 }, 'close');
  fake.world.afterEvents.itemUse.fire({ itemStack: book, source: player });
  await until(() => asked() > askedBefore);
  await fake.advanceTicks(4);
  assert.equal(reportLines.filter(event => event.event === 'start_over').length, 1);
  assert.ok(!player.messages.some(text => text.includes('once a day')));
  assert.ok(page().parts.some(part => part.type === 'button' && part.args[0].includes('Retire these islands, begin again')));
});

test('a player who sleeps while others are awake wakes beside the bed with their night counted', async () => {
  assert.equal(fake.world.gameRules.playersSleepingPercentage, 100, 'the game skips a night only when everyone sleeps');
  const player = fake.players[0];
  const friend = fake.createPlayer('-222', 'Sam');
  fake.players.push(friend);
  fake.world.day = 5;
  fake.world.timeOfDay = 18000; // midnight
  const bed = { x: Math.floor(player.location.x), y: Math.floor(player.location.y), z: Math.floor(player.location.z) };
  const setBlock = (dx, dy, dz, type) => fake.world.getDimension().setBlockPermutation({ x: bed.x + dx, y: bed.y + dy, z: bed.z + dz }, fake.BlockPermutation.resolve(type));
  setBlock(0, 0, 0, 'minecraft:bed');
  setBlock(1, -1, 0, 'minecraft:stone');
  setBlock(1, 0, 0, 'minecraft:air');
  setBlock(1, 1, 0, 'minecraft:air');
  const messagesBefore = player.messages.length;
  player.isSleeping = true;
  await until(() => player.fades.length === 1);
  player.isSleeping = false; // teleporting gets a sleeper out of bed
  await until(() => player.messages.slice(messagesBefore).some(text => text.includes('You slept')));
  const message = player.messages.slice(messagesBefore).find(text => text.includes('You slept'));
  assert.match(message, /You slept\. Day \d+ has begun for you\./);
  assert.match(message, /still night on the server/);
  assert.match(message, /spawn point is set at this bed/);
  assert.match(message, /Monsters still roam the night/);
  assert.deepEqual({ x: player.location.x, y: player.location.y, z: player.location.z }, { x: bed.x + 1.5, y: bed.y, z: bed.z + 0.5 }, 'standing beside the bed');
  assert.ok(player.effects.has('night_vision'));
  assert.ok(player.lastEffect.duration > 0 && player.lastEffect.duration <= 6000, 'night vision until sunrise');
  assert.ok(!friend.messages.some(text => text.includes('You slept')), 'the friend who stayed up is not woken');
  friend.isValid = false;
  fake.world.timeOfDay = 0;
});

test('the lobby pad cannot be broken and operator events ignore players', async () => {
  const player = fake.players[0];
  const event = { block: { dimension: { id: 'minecraft:overworld' }, location: { x: 1, y: 63, z: -1 } }, player, cancel: false };
  fake.world.beforeEvents.playerBreakBlock.fire(event);
  assert.equal(event.cancel, true);
  fake.system.afterEvents.scriptEventReceive.fire({ id: 'skyblock:debug-build', message: '', sourceType: 'Entity', sourceEntity: player });
  await fake.advanceTicks(2);
  assert.ok(warnings.some(text => text.includes('Ignored skyblock:debug-build from Entity')));
});

test.after(() => {
  console.log = realLog;
  console.warn = realWarn;
  const unexpected = warnings.filter(text => !text.includes('Ignored skyblock:debug-build'));
  if (unexpected.length) {
    realLog(`warnings during scenario:\n${unexpected.join('\n')}`);
  }
});
