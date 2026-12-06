// Minecraft's own achievements, kept by the add-on because Bedrock switches the real ones off in
// a world with behavior packs and gives scripts no way to award them. Names and goals follow the
// Minecraft Wiki's Bedrock table (read 2026-12-06). Crafting and smelting are invisible to
// add-ons, so "craft X" and "smelt X" are earned by having X in your inventory, the rule the
// challenges already use. Release 1 holds the 72 the add-on can see; LATER and LEFT_OUT name the
// rest of the 130, so the three lists always add up to Minecraft's.
import { ITEM_GROUPS } from '../challenges/challenge-catalog.js';
import { Evidence, Medal, allOf, atLeast, count, distinct, min, on, oneSetOf } from './achievement-rules.js';

const { BRONZE, SILVER, GOLD } = Medal;
const M = name => `minecraft:${name}`;
const ids = (...names) => names.map(M);

const COLORS = ['white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink', 'gray', 'light_gray', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black'];
const TOOL_MATERIALS = ['wooden', 'stone', 'copper', 'iron', 'golden', 'diamond', 'netherite'];
const toolsOf = tool => TOOL_MATERIALS.map(material => M(`${material}_${tool}`));

export const MINECRAFT_GROUPS = Object.freeze({
  logs: Object.freeze([...ITEM_GROUPS.logs, M('pale_oak_log')]),
  wool: Object.freeze(COLORS.map(color => M(`${color}_wool`))),
  swords: Object.freeze(toolsOf('sword')),
  hoes: Object.freeze(toolsOf('hoe')),
  // One pickaxe, shovel, axe, and hoe of the same material (MOAR Tools).
  toolSets: Object.freeze(TOOL_MATERIALS.map(material => Object.freeze(['pickaxe', 'shovel', 'axe', 'hoe'].map(tool => M(`${material}_${tool}`))))),
  dyedShulkerBoxes: Object.freeze(COLORS.map(color => M(`${color}_shulker_box`))),
  fishBuckets: Object.freeze(ids('cod_bucket', 'salmon_bucket', 'tropical_fish_bucket', 'pufferfish_bucket')),
  skeletons: Object.freeze(ids('skeleton', 'wither_skeleton', 'stray', 'bogged', 'parched')),
  oakSigns: Object.freeze(ids('standing_sign', 'wall_sign')),
  chests: Object.freeze(ids('chest', 'trapped_chest')),
});

const G = MINECRAFT_GROUPS;
// `how`: what earns it here, when that differs from Minecraft's own words.
const minecraft = (id, name, what, medal, rule, how = null) => Object.freeze({ id, name, what, medal, group: 'minecraft', secret: false, rule, how });
const hold = items => on(Evidence.LOOK, { items: typeof items === 'string' ? [items] : items });
const holdAll = items => on(Evidence.LOOK, { items: allOf(...items.map(item => [item])) });
const wearAll = items => on(Evidence.LOOK, { armor: allOf(...items.map(item => [item])) });
const kill = (types, extra = {}) => on(Evidence.KILL, { type: typeof types === 'string' ? [types] : types, ...extra });
const eat = item => on(Evidence.EAT, { item });
const place = (blocks, extra = {}) => on(Evidence.PLACE, { block: typeof blocks === 'string' ? [blocks] : blocks, ...extra });
const born = types => on(Evidence.BORN, { type: types });
const tame = type => on(Evidence.TAME, { type });
const armorOf = material => ['helmet', 'chestplate', 'leggings', 'boots'].map(piece => M(`${material}_${piece}`));

// A Minecraft day is 20 minutes of play.
export const MINUTES_PER_DAY = 20;
export const STACKS_IN_A_CHEST = 27;

export const MINECRAFT_ACHIEVEMENTS = Object.freeze([
  // Bedrock does not tell add-ons when a player opens their inventory: it is given on the first visit.
  minecraft('taking_inventory', 'Taking Inventory', 'Open your inventory.', BRONZE, on(Evidence.FIRST_VISIT), 'Given on your first visit'),
  minecraft('getting_wood', 'Getting Wood', 'Punch a tree until a block of wood pops out.', BRONZE, hold(G.logs)),
  minecraft('benchmaking', 'Benchmaking', 'Craft a Crafting Table with four blocks of wooden planks.', BRONZE, hold(M('crafting_table'))),
  minecraft('time_to_mine', 'Time to Mine!', 'Use planks and sticks to make a pickaxe.', BRONZE, hold(M('wooden_pickaxe'))),
  minecraft('time_to_strike', 'Time to Strike!', 'Use planks and sticks to make a sword.', BRONZE, hold(G.swords)),
  minecraft('monster_hunter', 'Monster Hunter', 'Attack and destroy a monster.', BRONZE, on(Evidence.KILL, { monster: true })),
  minecraft('getting_an_upgrade', 'Getting an Upgrade', 'Construct a better pickaxe.', BRONZE, hold(M('stone_pickaxe'))),
  minecraft('moar_tools', 'MOAR Tools', 'Construct one type of each tool.', BRONZE, on(Evidence.LOOK, { items: oneSetOf(...G.toolSets) })),
  minecraft('hot_topic', 'Hot Topic', 'Construct a furnace out of eight cobblestone blocks.', BRONZE, hold(M('furnace'))),
  minecraft('pork_chop', 'Pork Chop', 'Cook and eat a porkchop.', BRONZE, eat(M('cooked_porkchop'))),
  minecraft('acquire_hardware', 'Acquire Hardware', 'Smelt an iron ingot.', BRONZE, hold(M('iron_ingot'))),
  minecraft('diamonds', 'DIAMONDS!', 'Acquire diamonds with your iron tools.', BRONZE, hold(M('diamond'))),
  minecraft('chestful_of_cobblestone', 'Chestful of Cobblestone', 'Mine 1,728 Cobblestone and place it in a chest.', BRONZE,
    on(Evidence.OPEN, { block: G.chests, counts: atLeast(M('cobblestone'), STACKS_IN_A_CHEST * 64) })),
  minecraft('time_to_farm', 'Time to Farm!', 'Make a Hoe.', BRONZE, hold(G.hoes)),
  minecraft('repopulation', 'Repopulation', 'Breed two cows with wheat.', BRONZE, born(ids('cow', 'mooshroom'))),
  minecraft('cow_tipper', 'Cow Tipper', 'Harvest some leather.', BRONZE, hold(M('leather'))),
  minecraft('have_a_shearful_day', 'Have a Shearful Day', 'Use Shears to obtain wool from a sheep.', BRONZE, on(Evidence.INTERACT, { type: [M('sheep')], item: [M('shears')] })),
  // The colours do not have to be carried at the same time.
  minecraft('rainbow_collection', 'Rainbow Collection', 'Gather all 16 colors of wool.', BRONZE, distinct(Evidence.LOOK, {}, 'items', G.wool)),
  minecraft('artificial_selection', 'Artificial Selection', 'Breed a mule from a horse and a donkey.', BRONZE, born([M('mule')])),
  minecraft('bake_bread', 'Bake Bread', 'Turn wheat into bread.', BRONZE, hold(M('bread'))),
  minecraft('the_lie', 'The Lie', 'Bake a cake using: wheat, sugar, milk, and eggs.', BRONZE, hold(M('cake'))),
  minecraft('delicious_fish', 'Delicious Fish', 'Catch and cook a fish!', BRONZE, hold(M('cooked_cod'))),
  minecraft('local_brewery', 'Local Brewery', 'Brew a potion.', BRONZE, on(Evidence.LOOK, { brewed: true })),
  minecraft('pot_planter', 'Pot Planter', 'Craft and place a Flower Pot.', BRONZE, place(M('flower_pot'))),
  minecraft('its_a_sign', "It's a Sign!", 'Craft and place an Oak Sign.', BRONZE, place(G.oakSigns)),
  minecraft('top_of_the_world', 'Top of the World', 'Place scaffolding to the world limit.', BRONZE, place(M('scaffolding'), { atBuildLimit: true })),
  minecraft('body_guard', 'Body Guard', 'Create an Iron Golem.', BRONZE, on(Evidence.MADE, { type: [M('iron_golem')] })),
  minecraft('zombie_doctor', 'Zombie Doctor', 'Cure a zombie villager.', BRONZE,
    on(Evidence.INTERACT, { type: ids('zombie_villager', 'zombie_villager_v2'), item: [M('golden_apple')], targetEffects: ['weakness'] })),
  minecraft('kill_the_beast', 'Kill the Beast!', 'Defeat a Ravager.', BRONZE, kill(M('ravager'))),
  // Bedrock awards it for drinking an Ominous Bottle.
  minecraft('bad_feeling', "I've got a bad feeling about this", 'Kill a Pillager Captain.', BRONZE, eat(M('ominous_bottle')), 'Drink an Ominous Bottle'),
  minecraft('enchanter', 'Enchanter', 'Construct an Enchanting Table.', BRONZE, hold(M('enchanting_table'))),
  minecraft('librarian', 'Librarian', 'Build some bookshelves to improve your enchantment table.', BRONZE, hold(M('bookshelf'))),
  minecraft('overpowered', 'Overpowered', 'Eat an Enchanted Apple', BRONZE, eat(M('enchanted_golden_apple'))),
  minecraft('stayin_frosty', "Stayin' Frosty", 'Swim in lava while having the Fire Resistance effect.', BRONZE, on(Evidence.LOOK, { inLava: true, effects: ['fire_resistance'] })),
  minecraft('dispense_with_this', 'Dispense With This', 'Construct a Dispenser.', BRONZE, hold(M('dispenser'))),
  minecraft('dry_spell', 'Dry Spell', 'Dry a sponge in a furnace', BRONZE, hold(M('sponge'))),
  minecraft('marine_biologist', 'I am a Marine Biologist', 'Collect a fish in a bucket', BRONZE, hold(G.fishBuckets)),
  minecraft('me_gold', 'Me Gold!', 'Dig up a buried treasure', BRONZE, on(Evidence.EXPEDITION, { event: 'treasure' }), "Dig up the Shipwreck expedition's buried chest"),
  minecraft('ahoy', 'Ahoy!', 'Find a shipwreck', BRONZE, on(Evidence.EXPEDITION, { event: 'entered', expeditionId: 'shipwreck' }), 'Enter the Shipwreck expedition'),
  minecraft('the_deep_end', 'The Deep End', 'Defeat an Elder Guardian', GOLD, kill(M('elder_guardian'))),
  minecraft('iron_man', 'Iron Man', 'Wear a full suit of Iron Armor.', BRONZE, wearAll(armorOf('iron'))),
  minecraft('camouflage', 'Camouflage', 'Kill a mob while wearing the same type of mob head.', BRONZE, on(Evidence.KILL, { camouflaged: true })),
  // Bedrock counts the set in the inventory, worn or not.
  minecraft('cover_me_in_debris', 'Cover me in debris', 'Wear a full set of Netherite armor', GOLD, holdAll(armorOf('netherite'))),
  minecraft('archer', 'Archer', 'Kill a Creeper with Bow and Arrows.', BRONZE, kill(M('creeper'), { projectile: [M('arrow')] })),
  minecraft('sniper_duel', 'Sniper Duel', 'Kill a Skeleton with a Bow and Arrows from more than 50 meters.', SILVER,
    kill(G.skeletons, { projectile: [M('arrow')], distance: min(50) })),
  // Nine hearts are 18 points of damage; 50 hearts are 100.
  minecraft('overkill', 'Overkill', 'Deal nine hearts of damage in a single hit.', SILVER, on(Evidence.HIT, { damage: min(18) })),
  minecraft('over_overkill', 'Over-Overkill', 'Deal 50 hearts of damage in a single hit using the Mace', GOLD, on(Evidence.HIT, { damage: min(100), weapon: [M('mace')] })),
  minecraft('feeling_ill', 'Feeling Ill', 'Defeat an Evoker', BRONZE, kill(M('evocation_illager'))),
  minecraft('into_the_nether', 'Into The Nether', 'Entered the Nether.', BRONZE, on(Evidence.DIMENSION, { to: M('nether') })),
  minecraft('return_to_sender', 'Return to Sender', 'Destroy a Ghast with a fireball.', BRONZE, kill(M('ghast'), { projectile: [M('fireball')] })),
  minecraft('into_fire', 'Into Fire', 'Relieve a Blaze of its rod.', BRONZE, hold(M('blaze_rod'))),
  minecraft('the_beginning_question', 'The Beginning?', 'Spawn the Wither', BRONZE, on(Evidence.MADE, { type: [M('wither')] })),
  minecraft('the_beginning', 'The Beginning.', 'Kill the Wither', GOLD, kill(M('wither'))),
  minecraft('the_end_question', 'The End?', 'Enter an End Portal', BRONZE, on(Evidence.DIMENSION, { to: M('the_end') })),
  minecraft('the_end', 'The End.', 'Kill the Ender Dragon', GOLD, kill(M('ender_dragon'))),
  minecraft('you_need_a_mint', 'You Need a Mint', 'Collect dragons breath in a glass bottle', BRONZE, hold(M('dragon_breath'))),
  minecraft('with_our_powers_combined', 'With Our Powers Combined!', 'Have all 3 froglights in your inventory', BRONZE,
    holdAll(ids('ochre_froglight', 'verdant_froglight', 'pearlescent_froglight'))),
  minecraft('planting_the_past', 'Planting the past', 'Plant any Sniffer seed', BRONZE, place(ids('torchflower_crop', 'pitcher_crop'))),
  minecraft('heart_transplanter', 'Heart Transplanter', 'Place a Creaking Heart with the correct alignment between two Pale Oak Log blocks', BRONZE,
    place(M('creaking_heart'), { heartBetweenLogs: true })),
  minecraft('stay_hydrated', 'Stay Hydrated!', 'Place a Dried Ghast block into water', BRONZE, place(M('dried_ghast'), { waterlogged: true })),
  minecraft('organizational_wizard', 'Organizational Wizard', 'Name a Shulker Box with an Anvil', BRONZE, on(Evidence.LOOK, { named: G.dyedShulkerBoxes })),
  // Bedrock does not show add-ons a pot's sherds: carrying a decorated pot earns it.
  minecraft('careful_restoration', 'Careful restoration', 'Make a Decorated Pot out of 4 Pottery Sherds', BRONZE, hold(M('decorated_pot')), 'Carry a Decorated Pot'),
  minecraft('one_pickle_two_pickle', 'One Pickle, Two Pickle, Sea Pickle, Four', 'Place four Sea Pickles in a group', BRONZE, place(M('sea_pickle'), { fourPickles: true })),
  minecraft('revaulting', 'Revaulting', 'Unlock an Ominous Vault with an Ominous Trial Key', BRONZE, on(Evidence.USE_ON, { block: [M('vault')], item: [M('ominous_trial_key')] })),
  minecraft('free_diver', 'Free Diver', 'Stay underwater for 2 minutes', BRONZE, on(Evidence.UNDERWATER, { seconds: min(120) })),
  minecraft('sleep_with_the_fishes', 'Sleep with the Fishes', 'Spend a day underwater.', SILVER, on(Evidence.UNDERWATER, { seconds: min(MINUTES_PER_DAY * 60) })),
  minecraft('passing_the_time', 'Passing the Time', 'Play for 100 days.', GOLD, count(Evidence.PLAYED, {}, 100 * MINUTES_PER_DAY)),
  minecraft('zoologist', 'Zoologist', 'Breed two pandas with bamboo', BRONZE, born([M('panda')])),
  minecraft('saddle_up', 'Saddle Up', 'Tame a horse.', BRONZE, tame([M('horse')])),
  minecraft('leader_of_the_pack', 'Leader of the Pack', 'Befriend five wolves.', BRONZE, count(Evidence.TAME, { type: [M('wolf')] }, 5)),
  minecraft('lion_hunter', 'Lion Hunter', 'Gain the trust of an Ocelot.', BRONZE, tame([M('ocelot')])),
  minecraft('plethora_of_cats', 'Plethora of Cats', 'Befriend twenty stray cats.', BRONZE, count(Evidence.TAME, { type: [M('cat')] }, 20)),
]);

// Minecraft's achievements for a later release: they need more work, or a guess at what the
// player meant to do.
export const MINECRAFT_LATER = Object.freeze([
  'Cheating Death', 'Bullseye', 'Beam Me Up', 'Trampoline', 'Who Needs Rockets?', 'Do a Barrel Roll!', 'Sticky Situation',
  'When Pigs Fly', 'Whatever Floats Your Goat', 'Great View From Up Here', 'Moskstraumen', 'Taste of Your Own Medicine',
  "We're being attacked!", 'Sound the Alarm!', 'Inception', 'Wax on, Wax off', 'Smithing with style', 'The Beaconator',
  'The End... Again...', 'Castaway', 'Feels Like Home', 'On A Rail', 'It Spreads', 'The Healing Power of Friendship!',
  'Sound of Music', 'Hot tourist destination', 'Super Fuel', 'Renewable Energy', 'Alternative Fuel', 'Bee our guest',
  'Total Beelocation', 'Tie Dye Outfit', 'Fruit on the Loom', 'Mob Kabob', 'Uh-oh.', 'Oooh, shiny!',
]);

// Minecraft's achievements left out: Bedrock cannot show them to an add-on, or they cannot happen
// in a void sky world. Adventuring Time is counted with Skyblock's own, adapted to the biome
// islands.
export const MINECRAFT_LEFT_OUT = Object.freeze([
  'The Haggler', 'Buy Low, Sell High', 'Master Trader', 'Star trader', 'Treasure Hunter',
  'Atlantis?', 'Sail the 7 Seas', 'Let It Go!', 'Echolocation', 'Sneak 100', 'Caves and Cliffs',
  'Map Room', 'Freight Station', 'Smelt Everything!', 'Crafters Crafting Crafters', 'Disenchanted',
  'Diamonds to you!', 'Where have you been?', 'So I Got That Going for Me', 'Birthday Song',
  'Super Sonic',
]);
export const ADAPTED_FROM_MINECRAFT = Object.freeze(['Adventuring Time']);

// Minecraft's count on Bedrock, every platform (the Minecraft Wiki, 2026-12-06).
export const MINECRAFT_TOTAL = 130;
