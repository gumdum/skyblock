// The Exchange counter in the Trading Hall: the server's own fixed prices, and where coins first
// come from. It buys basic produce cheaply, so nobody gets rich by stripping a fresh run's islands
// with Start Over, and it sells only things that skip no part of the Skyblock grind: seeds,
// saplings, flowers, and a few handy items. Never ores, ingots, raw metal, gems, or anything an
// ore generator upgrade costs (Gumdum, 2026-12-10).
//
// Each line: { item, bundle, coins }: `bundle` items for `coins` coins.
import { DomainError } from '../shared/errors/domain-error.js';

const M = id => `minecraft:${id}`;
const line = (item, bundle, coins) => Object.freeze({ item: M(item), bundle, coins });

const LOGS = ['oak', 'spruce', 'birch', 'jungle', 'acacia', 'dark_oak', 'mangrove', 'cherry', 'pale_oak'];
const SAPLINGS = ['oak', 'spruce', 'birch', 'jungle', 'acacia', 'dark_oak', 'cherry', 'pale_oak'];
const FLOWERS = [
  'dandelion', 'poppy', 'blue_orchid', 'allium', 'azure_bluet', 'red_tulip', 'orange_tulip', 'white_tulip', 'pink_tulip',
  'oxeye_daisy', 'cornflower', 'lily_of_the_valley',
];

// What the Exchange buys from players.
export const EXCHANGE_BUYS = Object.freeze([
  line('cobblestone', 64, 2),
  line('stone', 64, 3),
  ...LOGS.map(wood => line(`${wood}_log`, 16, 2)),
  line('wheat', 16, 3),
  line('carrot', 32, 3),
  line('potato', 32, 3),
  line('beetroot', 16, 2),
  line('sugar_cane', 32, 3),
  line('pumpkin', 8, 3),
  line('melon_slice', 32, 3),
  line('cactus', 16, 2),
  line('bamboo', 32, 2),
  line('kelp', 32, 2),
  line('apple', 8, 3),
  line('egg', 16, 2),
  line('feather', 8, 2),
  line('leather', 4, 3),
  line('white_wool', 4, 2),
  line('bone', 8, 2),
  line('rotten_flesh', 16, 2),
  line('string', 8, 2),
  line('spider_eye', 4, 2),
  line('gunpowder', 4, 4),
  line('slime_ball', 4, 4),
  line('ender_pearl', 2, 4),
]);

// What the Exchange sells to players.
export const EXCHANGE_SELLS = Object.freeze([
  line('wheat_seeds', 8, 3),
  line('beetroot_seeds', 8, 6),
  line('pumpkin_seeds', 4, 8),
  line('melon_seeds', 4, 8),
  line('cocoa_beans', 4, 10),
  line('sweet_berries', 4, 10),
  line('glow_berries', 4, 15),
  line('sugar_cane', 4, 10),
  line('cactus', 2, 10),
  line('bamboo', 4, 10),
  ...SAPLINGS.map(wood => line(`${wood}_sapling`, 1, 15)),
  line('mangrove_propagule', 1, 15),
  ...FLOWERS.map(flower => line(flower, 1, 5)),
  line('clay_ball', 16, 10),
  line('gravel', 16, 6),
  line('red_sand', 16, 8),
  line('podzol', 4, 10),
  line('mycelium', 1, 25),
  line('lead', 1, 20),
  line('saddle', 1, 50),
  line('name_tag', 1, 60),
]);

// Most bundles of one line in one go: a full inventory of most things.
export const MAX_BUNDLES = 36;

const find = (lines, item) => lines.find(entry => entry.item === item) ?? null;
export const exchangeBuyLine = item => find(EXCHANGE_BUYS, item);
export const exchangeSellLine = item => find(EXCHANGE_SELLS, item);

function checkBundles(bundles) {
  if (!Number.isInteger(bundles) || bundles < 1 || bundles > MAX_BUNDLES) {
    throw new DomainError('bad_amount', `Choose between 1 and ${MAX_BUNDLES} at a time.`);
  }
}

// A player selling to the Exchange: what to take and how many coins to pay.
export function sellToExchange(item, bundles, carriedCount) {
  const entry = exchangeBuyLine(item);
  if (!entry) {
    throw new DomainError('not_bought', 'The Exchange does not buy that.');
  }
  checkBundles(bundles);
  const count = entry.bundle * bundles;
  if (carriedCount < count) {
    throw new DomainError('not_enough', `You need ${count} and carry ${carriedCount}.`);
  }
  return Object.freeze({ take: Object.freeze({ item, count }), coins: entry.coins * bundles });
}

// A player buying from the Exchange: how many coins it costs and what to give.
export function buyFromExchange(item, bundles) {
  const entry = exchangeSellLine(item);
  if (!entry) {
    throw new DomainError('not_sold', 'The Exchange does not sell that.');
  }
  checkBundles(bundles);
  return Object.freeze({ give: Object.freeze({ item, count: entry.bundle * bundles }), coins: entry.coins * bundles });
}
