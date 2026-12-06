// The Skyblock challenge catalog: 31 one-time challenges in four tiers. Collect and craft
// challenges are checked against what the player carries (Bedrock scripts cannot see crafting, so
// a craft challenge asks you to hold what you made); build challenges count placed blocks around
// the player on their own archipelago. Nothing is taken from the player when they complete one.

const M = id => `minecraft:${id}`;

export const ChallengeKind = Object.freeze({ COLLECT: 'collect', CRAFT: 'craft', BUILD: 'build' });

// Rank Up (Gumdum, 2026-12-04): finish every challenge of a tier, then spend this many experience
// levels to earn the tier's title. Ranking up a tier opens the next one, and the expedition gates
// of that tier.
export const RANK_LEVELS = Object.freeze({ sprout: 10, settler: 20, builder: 30, master: 40 });

export const TIERS = Object.freeze([
  { id: 'sprout', number: 1, name: 'Sprout' },
  { id: 'settler', number: 2, name: 'Settler' },
  { id: 'builder', number: 3, name: 'Builder' },
  { id: 'master', number: 4, name: 'Master' },
]);

const WOODS = ['oak', 'spruce', 'birch', 'jungle', 'acacia', 'dark_oak', 'mangrove', 'cherry'];
const COLORS = ['white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink', 'gray', 'light_gray', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black'];

export const ITEM_GROUPS = Object.freeze({
  logs: WOODS.map(wood => M(`${wood}_log`)),
  saplings: [...WOODS.filter(wood => wood !== 'mangrove').map(wood => M(`${wood}_sapling`)), M('mangrove_propagule'), M('azalea'), M('flowering_azalea')],
  wool: COLORS.map(color => M(`${color}_wool`)),
  planks: [...WOODS, 'bamboo'].map(wood => M(`${wood}_planks`)),
  fences: [...WOODS, 'bamboo'].map(wood => M(`${wood}_fence`)),
});

const need = (ids, count) => ({ ids: Object.freeze(typeof ids === 'string' ? [ids] : [...ids]), count });
const give = (item, count) => ({ item: M(item), count });

function challenge(tier, id, kind, title, requirement, what, rewards) {
  return Object.freeze({ id, tier, kind, title, requirement: Object.freeze(requirement), what, rewards: Object.freeze(rewards.map(Object.freeze)) });
}

const { COLLECT, CRAFT, BUILD } = ChallengeKind;

export const CHALLENGES = Object.freeze([
  challenge('sprout', 'timber', COLLECT, 'Timber!', need(ITEM_GROUPS.logs, 16), '16 logs', [give('bone_meal', 8)]),
  challenge('sprout', 'cobblestone', COLLECT, 'Rock Solid', need(M('cobblestone'), 32), '32 cobblestone', [give('coal', 8)]),
  challenge('sprout', 'crafting_table', CRAFT, 'Workbench', need(M('crafting_table'), 1), 'a crafting table', [give('apple', 3)]),
  challenge('sprout', 'stone_pickaxe', CRAFT, 'Stone Age', need(M('stone_pickaxe'), 1), 'a stone pickaxe', [give('iron_ingot', 2)]),
  challenge('sprout', 'furnace', CRAFT, 'Hot Stuff', need(M('furnace'), 1), 'a furnace', [give('sand', 8)]),
  challenge('sprout', 'saplings', COLLECT, 'Tree Hugger', need(ITEM_GROUPS.saplings, 4), '4 saplings', [give('pumpkin_seeds', 2)]),
  challenge('sprout', 'wheat', COLLECT, 'Farmer', need(M('wheat'), 16), '16 wheat', [give('carrot', 2)]),
  challenge('sprout', 'torches', CRAFT, 'Light It Up', need(M('torch'), 16), '16 torches', [give('potato', 2)]),

  challenge('settler', 'iron', COLLECT, 'Ironclad', need(M('iron_ingot'), 8), '8 iron ingots', [give('dirt', 16)]),
  challenge('settler', 'iron_pickaxe', CRAFT, 'Iron Pick', need(M('iron_pickaxe'), 1), 'an iron pickaxe', [give('lava_bucket', 1)]),
  challenge('settler', 'sugar_cane', COLLECT, 'Sweet Tooth', need(M('sugar_cane'), 16), '16 sugar cane', [give('leather', 3)]),
  challenge('settler', 'bread', CRAFT, 'Baker', need(M('bread'), 16), '16 bread', [give('beetroot_seeds', 4)]),
  challenge('settler', 'glass', CRAFT, 'Glassblower', need(M('glass'), 16), '16 glass', [give('experience_bottle', 4)]),
  challenge('settler', 'clay', COLLECT, 'Mud Pies', need(M('clay_ball'), 8), '8 clay balls', [give('cocoa_beans', 2)]),
  challenge('settler', 'wool', COLLECT, 'Shear Luck', need(ITEM_GROUPS.wool, 8), '8 wool', [give('bone', 8)]),
  challenge('settler', 'bone_meal', COLLECT, 'Green Thumb', need(M('bone_meal'), 16), '16 bone meal', [give('grass_block', 4)]),

  challenge('builder', 'farmland', BUILD, 'Fields of Gold', need(M('farmland'), 16), '16 farmland', [give('bone_meal', 16)]),
  challenge('builder', 'lit_up', BUILD, 'Night Light', need(M('torch'), 8), '8 placed torches', [give('lantern', 4)]),
  challenge('builder', 'cabin', BUILD, 'Log Cabin', need(ITEM_GROUPS.planks, 32), '32 placed planks', [give('dirt', 32)]),
  challenge('builder', 'windows', BUILD, 'Room With a View', need(M('glass'), 8), '8 placed glass', [give('painting', 2)]),
  challenge('builder', 'storage', BUILD, 'Hoarder', need(M('chest'), 4), '4 placed chests', [give('hopper', 1)]),
  challenge('builder', 'bed', BUILD, 'Sweet Dreams', need(M('bed'), 1), 'a placed bed', [give('experience_bottle', 8)]),
  challenge('builder', 'pen', BUILD, 'Animal Pen', need(ITEM_GROUPS.fences, 16), '16 placed fences', [give('lead', 2)]),
  challenge('builder', 'composter', BUILD, 'Compost Heap', need(M('composter'), 1), 'a placed composter', [give('podzol', 4)]),

  challenge('master', 'diamond', COLLECT, 'Sky Diamond', need(M('diamond'), 1), 'a diamond', [give('golden_apple', 2)]),
  challenge('master', 'gold', COLLECT, 'Gold Rush', need(M('gold_ingot'), 4), '4 gold ingots', [give('ender_pearl', 2)]),
  challenge('master', 'obsidian', COLLECT, 'Portal Ready', need(M('obsidian'), 10), '10 obsidian', [give('flint_and_steel', 1)]),
  challenge('master', 'emerald', COLLECT, 'Green Gem', need(M('emerald'), 1), 'an emerald', [give('name_tag', 2)]),
  challenge('master', 'cake', CRAFT, 'Piece of Cake', need(M('cake'), 1), 'a cake', [give('golden_carrot', 8)]),
  challenge('master', 'netherrack', COLLECT, 'Down Below', need(M('netherrack'), 16), '16 netherrack', [give('nether_wart', 4)]),
  challenge('master', 'lapis', COLLECT, 'Feeling Blue', need(M('lapis_lazuli'), 8), '8 lapis lazuli', [give('experience_bottle', 16)]),
]);

export function findChallenge(id) {
  return CHALLENGES.find(candidate => candidate.id === id) ?? null;
}

export function challengesIn(tierId) {
  return CHALLENGES.filter(candidate => candidate.tier === tierId);
}

export function tierOf(id) {
  return TIERS.find(tier => tier.id === id) ?? null;
}

export function previousTier(tierId) {
  const index = TIERS.findIndex(tier => tier.id === tierId);
  return index > 0 ? TIERS[index - 1] : null;
}

// Where a build challenge looks (Gumdum, 2026-12-06): blocks placed up to `reach` blocks away
// across, `below` blocks down and `above` blocks up from where the player stands, on their own
// islands. It is checked once when the player opens a tier page with build challenges and again
// when they tap one, never in the background.
export const BUILD_AREA = Object.freeze({ reach: 8, below: 4, above: 6 });

// Every item and block id the challenges look for, so adapters count only what matters.
export function itemIdsToCount() {
  return [...new Set(CHALLENGES.filter(entry => entry.kind !== ChallengeKind.BUILD).flatMap(entry => entry.requirement.ids))];
}

export function blockIdsToCount() {
  return [...new Set(CHALLENGES.filter(entry => entry.kind === ChallengeKind.BUILD).flatMap(entry => entry.requirement.ids))];
}
