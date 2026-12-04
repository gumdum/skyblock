// Ore generator tiers: what a cobblestone or stone generator makes at each tier, and what the
// next upgrade costs. Odds are in hundredths of a percent (out of 10000). Each upgrade is paid with
// what the tier before it unlocks, so the path never dead-ends.
import { DomainError } from '../shared/errors/domain-error.js';

const M = id => `minecraft:${id}`;

export const ODDS_SCALE = 10000;
// The generator keeps the block it made (cobblestone or stone).
export const BASE = 'base';

const ore = name => M(`${name}_ore`);
const cost = (item, count) => Object.freeze({ item: M(item), count });

export const GENERATOR_TIERS = Object.freeze([
  {
    tier: 1, name: 'Pebble',
    odds: { [BASE]: 9250, [ore('coal')]: 500, [ore('iron')]: 250 },
    cost: [],
  },
  {
    tier: 2, name: 'Copper',
    odds: { [BASE]: 8750, [ore('coal')]: 600, [ore('iron')]: 400, [ore('copper')]: 250 },
    cost: [cost('cobblestone', 256), cost('coal', 32), cost('iron_ingot', 16)],
  },
  {
    tier: 3, name: 'Gilded',
    odds: { [BASE]: 8250, [ore('coal')]: 600, [ore('iron')]: 500, [ore('copper')]: 250, [ore('gold')]: 200, [ore('redstone')]: 200 },
    cost: [cost('cobblestone', 512), cost('iron_ingot', 64), cost('copper_ingot', 32)],
  },
  {
    tier: 4, name: 'Azure',
    odds: { [BASE]: 7750, [ore('coal')]: 600, [ore('iron')]: 600, [ore('copper')]: 250, [ore('gold')]: 300, [ore('redstone')]: 250, [ore('lapis')]: 250 },
    cost: [cost('cobblestone', 512), cost('iron_ingot', 128), cost('gold_ingot', 32), cost('redstone', 64)],
  },
  {
    tier: 5, name: 'Gem',
    odds: {
      [BASE]: 7475, [ore('coal')]: 600, [ore('iron')]: 650, [ore('copper')]: 250, [ore('gold')]: 350, [ore('redstone')]: 300, [ore('lapis')]: 300,
      [ore('emerald')]: 50, [ore('diamond')]: 25,
    },
    cost: [cost('cobblestone', 1024), cost('iron_ingot', 128), cost('gold_ingot', 64), cost('redstone', 128), cost('lapis_lazuli', 64)],
  },
].map(entry => Object.freeze({ ...entry, odds: Object.freeze(entry.odds), cost: Object.freeze(entry.cost) })));

export const MAX_TIER = GENERATOR_TIERS.length;

export function tierInfo(tier) {
  const found = GENERATOR_TIERS.find(entry => entry.tier === tier);
  if (!found) {
    throw new DomainError('unknown_tier', `There is no generator tier ${tier}.`);
  }
  return found;
}

// What a freshly formed generator block becomes, for a roll in [0, 1). Null keeps it as it is.
export function rollGeneratorBlock(tier, roll) {
  const { odds } = tierInfo(tier);
  let point = Math.min(ODDS_SCALE - 1, Math.max(0, Math.floor(roll * ODDS_SCALE)));
  for (const [block, weight] of Object.entries(odds)) {
    if (point < weight) {
      return block === BASE ? null : block;
    }
    point -= weight;
  }
  return null;
}

// The upgrade to the next tier, or null at the top.
export function nextUpgrade(tier) {
  return tier >= MAX_TIER ? null : tierInfo(tier + 1);
}
