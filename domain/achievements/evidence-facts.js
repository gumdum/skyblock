// What a piece of evidence means, beyond what the game reported: a crop at full growth, a kill
// made wearing the victim's own head, a scaffold at the top of the world. The adapters report
// plain block states and item ids; the Minecraft knowledge that reads them lives here.
import { Evidence, normalizeEvidence } from './achievement-rules.js';

const M = name => `minecraft:${name}`;

// The block state that counts a crop's growth, and its value when fully grown.
export const CROP_GROWTH = Object.freeze({
  [M('wheat')]: Object.freeze({ state: 'growth', ripe: 7 }),
  [M('carrots')]: Object.freeze({ state: 'growth', ripe: 7 }),
  [M('potatoes')]: Object.freeze({ state: 'growth', ripe: 7 }),
  [M('beetroot')]: Object.freeze({ state: 'growth', ripe: 7 }),
  [M('nether_wart')]: Object.freeze({ state: 'age', ripe: 3 }),
  [M('cocoa')]: Object.freeze({ state: 'age', ripe: 2 }),
  [M('sweet_berry_bush')]: Object.freeze({ state: 'growth', ripe: 3 }),
});

// The head each mob drops or matches: wearing it while killing that mob is Camouflage.
export const MOB_HEADS = Object.freeze({
  [M('zombie')]: M('zombie_head'),
  [M('skeleton')]: M('skeleton_skull'),
  [M('creeper')]: M('creeper_head'),
  [M('wither_skeleton')]: M('wither_skeleton_skull'),
  [M('piglin')]: M('piglin_head'),
  [M('ender_dragon')]: M('dragon_head'),
});

// The highest block a player can place in each dimension (Top of the World).
export const BUILD_LIMIT = Object.freeze({ [M('overworld')]: 319, [M('nether')]: 127 });

const PALE_OAK_LOGS = Object.freeze([M('pale_oak_log'), M('stripped_pale_oak_log')]);

export function isFullyGrown(block, states) {
  const crop = CROP_GROWTH[block];
  const value = states && typeof states === 'object' ? states[crop?.state] : undefined;
  return Boolean(crop) && Number.isFinite(value) && value >= crop.ripe;
}

function placedFacts(evidence) {
  const neighbours = Array.isArray(evidence.axisNeighbours) ? evidence.axisNeighbours : [];
  const limit = BUILD_LIMIT[evidence.dimension];
  return {
    fourPickles: evidence.block === M('sea_pickle') && evidence.states?.cluster_count === 3,
    atBuildLimit: Number.isFinite(limit) && Number.isFinite(evidence.y) && evidence.y >= limit,
    heartBetweenLogs: evidence.block === M('creaking_heart') && neighbours.length === 2 && neighbours.every(id => PALE_OAK_LOGS.includes(id)),
  };
}

// Water bottles are potions to the game, but they are not brewed (Local Brewery).
const isBrewed = effectId => typeof effectId === 'string' && effectId !== '' && !/water/i.test(effectId);

// The evidence with its derived fields added, or null when it is not evidence at all.
export function describeEvidence(source) {
  const evidence = normalizeEvidence(source);
  if (!evidence) {
    return null;
  }
  switch (evidence.kind) {
    case Evidence.BREAK:
      return Object.freeze({ ...evidence, grown: isFullyGrown(evidence.block, evidence.states) });
    case Evidence.PLACE:
      return Object.freeze({ ...evidence, ...placedFacts(evidence) });
    case Evidence.KILL:
      return Object.freeze({ ...evidence, camouflaged: Boolean(MOB_HEADS[evidence.type]) && evidence.headgear === MOB_HEADS[evidence.type] });
    case Evidence.LOOK:
      return Object.freeze({ ...evidence, brewed: (evidence.potions ?? []).some(isBrewed) });
    default:
      return evidence;
  }
}
