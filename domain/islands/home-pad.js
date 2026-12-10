// The home pad: one bedrock block on every home island where Go Home, the respawn point, and
// visitors' warps land (Gumdum, 2026-12-10: "When I use the 'Go Home' button I warp into my
// cobblestone generator and am fried with lava. Make there 1 square on the island that is
// bedrock which is where the 'Go Home' will always take the player", choice A with a safety check,
// "plus remove the 'Set Warp' feature and use the bedrock block as the warp location for every
// island").
//
// Bedrock cannot be mined, but anyone may still build on it or pour lava beside it, so nobody is
// moved onto it blind: the blocks round the pad are read first, and a pad that is covered or has
// lava or fire beside it gives way to the nearest safe spot within LANDING_REACH columns.
//
// A new home island has its pad under the spawn from the start (island-blueprint.js). An island
// built before pads gets one the first time someone lands there: under the planned spawn if that
// spot is still clear, otherwise under the nearest safe spot, and only ever in place of plain
// ground (PAD_GROUND), never a block a player would miss.

export const PAD_BLOCK = 'minecraft:bedrock';
// How far from the pad a landing may be: columns out, and levels up or down.
export const LANDING_REACH = 5;
export const LANDING_RISE = 3;

// What a block is to someone standing there. An adapter reports block type ids; these rules turn
// them into cells, so the Minecraft knowledge stays here.
export const Cell = Object.freeze({
  AIR: 'air',           // nothing there
  PASSABLE: 'passable', // walk through it, but not on it: grass, flowers, torches, carpets
  WATER: 'water',       // no floor, but harmless beside you
  HAZARD: 'hazard',     // hurts: lava, fire, magma, cactus, berry bushes, powder snow
  SOLID: 'solid',       // anything else: a floor, and in the way
});

const M = id => `minecraft:${id}`;
const WATER = new Set(['water', 'flowing_water', 'bubble_column'].map(M));
const HAZARDS = new Set([
  'lava', 'flowing_lava', 'fire', 'soul_fire', 'magma', 'campfire', 'soul_campfire', 'cactus', 'sweet_berry_bush', 'wither_rose',
  'powder_snow', 'pointed_dripstone',
].map(M));
const PASSABLE = new Set([
  'short_grass', 'tall_grass', 'fern', 'large_fern', 'deadbush', 'short_dry_grass', 'tall_dry_grass', 'bush', 'firefly_bush', 'dandelion',
  'poppy', 'blue_orchid', 'allium', 'azure_bluet', 'red_tulip', 'orange_tulip', 'white_tulip', 'pink_tulip', 'oxeye_daisy', 'cornflower',
  'lily_of_the_valley', 'torchflower', 'pink_petals', 'wildflowers', 'leaf_litter', 'sunflower', 'lilac', 'rose_bush', 'peony',
  'vine', 'glow_lichen', 'snow_layer', 'redstone_wire', 'lever', 'ladder', 'tripwire', 'tripwire_hook', 'string', 'seagrass',
  'brown_mushroom', 'red_mushroom', 'sugar_cane', 'wheat', 'carrots', 'potatoes', 'beetroot', 'nether_sprouts', 'crimson_roots',
  'warped_roots', 'hanging_roots', 'spore_blossom', 'cave_vines', 'cave_vines_body_with_berries', 'cave_vines_head_with_berries',
  'pale_hanging_moss', 'closed_eyeblossom', 'open_eyeblossom', 'frame', 'glow_frame', 'light_block',
].map(M));
const PASSABLE_ENDINGS = /(torch|sapling|_button|pressure_plate|_carpet|rail|_sign|_banner|_coral_fan|_coral)$/;

// Plain ground a pad may take the place of on an island built before pads.
export const PAD_GROUND = new Set([
  'grass_block', 'dirt', 'coarse_dirt', 'dirt_with_roots', 'podzol', 'mycelium', 'moss_block', 'pale_moss_block', 'mud', 'clay', 'gravel',
  'sand', 'red_sand', 'sandstone', 'red_sandstone', 'stone', 'cobblestone', 'mossy_cobblestone', 'deepslate', 'cobbled_deepslate', 'tuff',
  'calcite', 'andesite', 'diorite', 'granite', 'snow', 'packed_ice', 'blue_ice', 'terracotta', 'netherrack', 'end_stone', 'blackstone',
  'basalt', 'grass_path', 'dirt_path',
].map(M));

export function cellOf(typeId) {
  if (typeId === null || typeId === undefined) {
    return null;
  }
  const id = String(typeId);
  if (id === M('air') || id === M('cave_air') || id === M('void_air')) {
    return Cell.AIR;
  }
  if (WATER.has(id)) {
    return Cell.WATER;
  }
  if (HAZARDS.has(id)) {
    return Cell.HAZARD;
  }
  if (PASSABLE.has(id) || PASSABLE_ENDINGS.test(id)) {
    return Cell.PASSABLE;
  }
  return Cell.SOLID;
}

export const mayBecomePad = typeId => typeId === PAD_BLOCK || PAD_GROUND.has(String(typeId));

// The pad under a spawn point ({ x + 0.5, y, z + 0.5 } standing on the block below y).
export function padUnder(spawn) {
  return Object.freeze({ x: Math.floor(spawn.x), y: Math.floor(spawn.y) - 1, z: Math.floor(spawn.z) });
}

// Where a player stands on the floor block `floor`: its middle, on top.
export function standOn(floor) {
  return Object.freeze({ x: floor.x + 0.5, y: floor.y + 1, z: floor.z + 0.5 });
}

export const samePlace = (a, b) => Boolean(a && b) && a.x === b.x && a.y === b.y && a.z === b.z;

const SIDES = [[1, 0], [-1, 0], [0, 1], [0, -1]];

// Whether a player may land on `floor`: true, false, or null while any block it needs is unknown
// (an unloaded chunk). cellAt({x, y, z}) -> Cell or null.
//   the floor is solid; the feet and head blocks are air or passable;
//   no lava, fire, or other hazard beside the feet or head, or just above the head.
export function isSafeLanding(cellAt, floor) {
  const at = (dx, dy, dz) => cellAt({ x: floor.x + dx, y: floor.y + dy, z: floor.z + dz });
  const ground = at(0, 0, 0);
  const feet = at(0, 1, 0);
  const head = at(0, 2, 0);
  const around = [at(0, 3, 0), ...SIDES.flatMap(([dx, dz]) => [at(dx, 1, dz), at(dx, 2, dz)])];
  const open = cell => cell === Cell.AIR || cell === Cell.PASSABLE;
  // A known reason to refuse wins over an unknown block elsewhere.
  if ((ground !== null && ground !== Cell.SOLID) || (feet !== null && !open(feet)) || (head !== null && !open(head))
      || around.includes(Cell.HAZARD)) {
    return false;
  }
  if ([ground, feet, head, ...around].includes(null)) {
    return null;
  }
  return true;
}

// The floors to try, nearest first: the pad, then outward column by column, each column at the
// pad's level, then one up, one down, two up, and so on.
export function landingCandidates(pad, { reach = LANDING_REACH, rise = LANDING_RISE } = {}) {
  const columns = [];
  for (let dx = -reach; dx <= reach; dx += 1) {
    for (let dz = -reach; dz <= reach; dz += 1) {
      if (dx * dx + dz * dz <= reach * reach) {
        columns.push({ dx, dz, distance: Math.hypot(dx, dz) });
      }
    }
  }
  columns.sort((a, b) => a.distance - b.distance || a.dx - b.dx || a.dz - b.dz);
  const levels = [0];
  for (let dy = 1; dy <= rise; dy += 1) {
    levels.push(dy, -dy);
  }
  return columns.flatMap(({ dx, dz }) => levels.map(dy => Object.freeze({ x: pad.x + dx, y: pad.y + dy, z: pad.z + dz })));
}

export const LandingStatus = Object.freeze({
  FOUND: 'found', // floor: where to land; onPad: whether it is the pad itself
  WAIT: 'wait',   // blocks still unknown: load the area round the pad and look again
  NONE: 'none',   // nowhere safe near the pad
});

// Where to land for the pad at `pad`. typeAt({x, y, z}) -> block type id, or null where the chunk
// is not loaded. Each block is read once.
export function findLanding(typeAt, pad, options = {}) {
  const seen = new Map();
  const cellAt = position => {
    const key = `${position.x},${position.y},${position.z}`;
    if (!seen.has(key)) {
      seen.set(key, cellOf(typeAt(position)));
    }
    return seen.get(key);
  };
  let unknown = false;
  for (const floor of landingCandidates(pad, options)) {
    const safe = isSafeLanding(cellAt, floor);
    if (safe === true) {
      return Object.freeze({ status: LandingStatus.FOUND, floor, onPad: samePlace(floor, pad) });
    }
    if (safe === null) {
      if (samePlace(floor, pad)) {
        return Object.freeze({ status: LandingStatus.WAIT });
      }
      unknown = true;
    }
  }
  return Object.freeze({ status: unknown ? LandingStatus.WAIT : LandingStatus.NONE });
}

// The blocks a landing search may read: the reach round the pad, the rise above and below, and
// the head room above the highest floor.
export function landingBounds(pad, { reach = LANDING_REACH, rise = LANDING_RISE } = {}) {
  return Object.freeze({
    min: Object.freeze({ x: pad.x - reach - 1, y: pad.y - rise, z: pad.z - reach - 1 }),
    max: Object.freeze({ x: pad.x + reach + 1, y: pad.y + rise + 3, z: pad.z + reach + 1 }),
  });
}
