// What counts as a generator: a cobblestone or stone block, broken by a player, in a spot that
// touches both lava and water. The add-on then watches that spot for the block to form again.

const M = id => `minecraft:${id}`;

export const GENERATOR_BLOCKS = Object.freeze([M('cobblestone'), M('stone')]);
export const LAVA_BLOCKS = Object.freeze([M('lava'), M('flowing_lava')]);
export const WATER_BLOCKS = Object.freeze([M('water'), M('flowing_water')]);
// Lava flows every 30 ticks in the Overworld; this leaves room for two flows and a little lag.
// On a real generator the block formed again 23 to 30 ticks after it was mined (tested on BDS
// 1.26.66.1). Anything sooner is a block a player put there, not one the generator made.
export const WATCH_TICKS = 100;
export const MIN_FORM_TICKS = 10;

export const isGeneratorBlock = typeId => GENERATOR_BLOCKS.includes(typeId);

// Whether a generator block that appeared `elapsedTicks` after the spot was mined formed by itself.
export const formedNaturally = elapsedTicks => elapsedTicks >= MIN_FORM_TICKS;

// neighbourTypes: the type ids of the six blocks touching the spot.
export function isGeneratorSpot(brokenTypeId, neighbourTypes) {
  if (!isGeneratorBlock(brokenTypeId)) {
    return false;
  }
  const around = new Set(neighbourTypes);
  return LAVA_BLOCKS.some(id => around.has(id)) && WATER_BLOCKS.some(id => around.has(id));
}
