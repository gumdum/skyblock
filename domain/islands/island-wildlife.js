// Island wildlife (Gumdum, 2026-12-06): each island's own animals keep coming back, as Bedrock
// would bring them in the island's real biome. The whole void world is one Plains biome, so on its
// own Bedrock only ever spawns Plains animals; this stands in for the biome.
//
// What spawns where is Mojang's own: the animals each biome spawns, their weights, herd sizes,
// ground blocks, and light, from the vanilla spawn rules (Mojang bedrock-samples 1.26.60.5,
// behavior_pack/spawn_rules), with the island's theme standing for the biome. Underground spawns
// (axolotls, cave fish) are left out: islands have no deep caves.
//
// Where: every spot on an archipelago belongs to its nearest island, at any height (Gumdum's
// option A), and the home island counts as Plains. A spot counts by area, not by the blocks
// there: a dug-out island built back up is still that island. The blocks only decide whether an
// animal can stand there, as in vanilla (cows on grass, turtles on sand).
//
// Sulfur cubes (Gumdum, 2026-12-08): the Sulfur Caves island's own, by the game's sulfur cube rule.
//
// Frostbites (Gumdum, 2026-12-08): the Ice Caves island's own, by the game's frostbite rule.
// They are monsters, so like slimes they come only in the dark and are not kept.
//
// Slimes (Gumdum, 2026-12-06): Bedrock spawns them in swamps and mangrove swamps on the surface,
// in the dark, between y 51 and 69 (hard-coded in the game, beyond the spawn rule's biome list).
// They are monsters, so they come only at night or in dark spots, have their own cap, and are not
// kept: like any monster they despawn when nobody is near.
//
// How much: a top-up adds one herd at a time, only on a spot 24 to 48 blocks from the player it is
// checked for and at least 24 blocks from every player, only while that island has fewer than
// WILDLIFE.cap of its own kinds of animal, and never removes an animal.

const GRASS = Object.freeze(['minecraft:grass_block']);
const SAND = Object.freeze(['minecraft:sand']);
const CAMEL_GROUND = Object.freeze(['minecraft:sand', 'minecraft:red_sand', 'minecraft:sandstone']);
const RABBIT_GROUND = Object.freeze(['minecraft:grass_block', 'minecraft:snow', 'minecraft:sand', 'minecraft:snow_layer']);
const ARMADILLO_GROUND = Object.freeze([
  'minecraft:grass_block', 'minecraft:red_sand', 'minecraft:coarse_dirt', 'minecraft:brown_terracotta',
  'minecraft:hardened_clay', 'minecraft:orange_terracotta', 'minecraft:light_gray_terracotta',
  'minecraft:red_terracotta', 'minecraft:white_terracotta', 'minecraft:yellow_terracotta',
]);
const WATER = Object.freeze(['minecraft:water', 'minecraft:flowing_water']);

export const Medium = Object.freeze({ LAND: 'land', WATER: 'water', MONSTER: 'monster' });

export const WILDLIFE = Object.freeze({
  everyTicks: 600, // one look per player every 30 seconds
  tries: 16, // spots tried per look
  nearest: 24, // no closer to any player than this (vanilla's own distance)
  farthest: 48,
  cap: Object.freeze({ [Medium.LAND]: 6, [Medium.WATER]: 6, [Medium.MONSTER]: 4 }), // per island
  daylight: Object.freeze({ from: 23000, to: 13000 }), // time of day animals spawn in (sky light 7+)
});

// The colour Bedrock gives farm animals in a warm or cold biome, set as their climate property.
const CLIMATE_PROPERTY = 'minecraft:climate_variant';
const WARM_FARM_THEMES = new Set(['badlands', 'jungle', 'bamboo_jungle', 'savanna']);
const COLD_FARM_THEMES = new Set(['taiga', 'dappled_forest']);
const FARM_ANIMALS = new Set(['minecraft:cow', 'minecraft:pig', 'minecraft:chicken']);
// The wolf coat each biome gives (the wolf's own spawn events).
const WOLF_EVENTS = Object.freeze({ oak_forest: 'minecraft:spawn_wild_woods', taiga: 'minecraft:spawn_wild_pale' });
// Frog colours by island (frog-climate.js): only the frogs' own island lists them.
const FROG_EVENTS = Object.freeze({ mangrove_swamp: 'spawn_warm' });

function animal(name, weight, herd, ground, minLight = 7, medium = Medium.LAND) {
  return Object.freeze({ type: `minecraft:${name}`, weight, herd: Object.freeze(herd), ground, minLight, medium, persistent: true });
}

// Swamp slimes: the dark (light 7 or less, or any spot at night), y 51 to 69, any solid ground.
const slime = Object.freeze({
  type: 'minecraft:slime', weight: 100, herd: Object.freeze([1, 1]), ground: null,
  minLight: null, maxLight: 7, height: Object.freeze({ min: 51, max: 69 }), medium: Medium.MONSTER, persistent: false,
});

// Frostbites (BDS 1.26.70.3 vanilla spawn_rules, minecraft:frostbite): in ice caves weight 50,
// herds of 2 to 4, light 7 or less, on the surface or underground, easy to hard.
const frostbite = Object.freeze({
  type: 'minecraft:frostbite', weight: 50, herd: Object.freeze([2, 4]), ground: null,
  minLight: null, maxLight: 7, medium: Medium.MONSTER, persistent: false,
});

// Strays (BDS 1.26.70.3 vanilla spawn_rules, minecraft:stray): in ice caves weight 10, herds of 1
// to 2, light 7 or less, on the surface or underground ("Strays and Frostbites can also spawn
// here", Bedrock 26.70 changelog).
const stray = Object.freeze({
  type: 'minecraft:stray', weight: 10, herd: Object.freeze([1, 2]), ground: null,
  minLight: null, maxLight: 7, medium: Medium.MONSTER, persistent: false,
});

const chicken = animal('chicken', 10, [2, 4], GRASS);
const cow = animal('cow', 8, [2, 3], GRASS);
const pig = animal('pig', 10, [1, 3], GRASS);
const sheep = animal('sheep', 12, [2, 3], GRASS);
const FARM = [chicken, cow, pig, sheep];

export const WILDLIFE_BY_THEME = Object.freeze({
  plains: Object.freeze([...FARM, animal('donkey', 1, [1, 3], GRASS), animal('horse', 4, [2, 6], GRASS)]),
  meadow: Object.freeze([animal('donkey', 1, [1, 2], GRASS), animal('rabbit', 2, [2, 6], RABBIT_GROUND), animal('sheep', 2, [2, 4], GRASS)]),
  oak_forest: Object.freeze([...FARM, animal('wolf', 5, [4, 4], GRASS)]),
  birch_forest: Object.freeze([...FARM]),
  dark_forest: Object.freeze([...FARM]),
  taiga: Object.freeze([...FARM, animal('fox', 8, [2, 4], null), animal('rabbit', 4, [2, 3], RABBIT_GROUND), animal('wolf', 8, [4, 4], GRASS)]),
  snowy_tundra: Object.freeze([animal('polar_bear', 1, [1, 2], null), animal('rabbit', 4, [2, 3], RABBIT_GROUND)]),
  ice_spikes: Object.freeze([animal('polar_bear', 1, [1, 2], null), animal('rabbit', 4, [2, 3], RABBIT_GROUND)]),
  desert: Object.freeze([animal('camel', 1, [1, 1], CAMEL_GROUND), animal('rabbit', 4, [2, 3], RABBIT_GROUND)]),
  badlands: Object.freeze([animal('armadillo', 6, [1, 2], ARMADILLO_GROUND), ...FARM]),
  jungle: Object.freeze([...FARM, animal('ocelot', 30, [1, 2], GRASS), animal('panda', 10, [1, 2], GRASS), animal('parrot', 40, [1, 2], GRASS)]),
  bamboo_jungle: Object.freeze([...FARM, animal('ocelot', 30, [1, 2], GRASS), animal('panda', 40, [1, 2], GRASS), animal('parrot', 40, [1, 2], GRASS)]),
  savanna: Object.freeze([
    animal('armadillo', 10, [2, 3], ARMADILLO_GROUND), ...FARM, animal('donkey', 1, [1, 1], GRASS),
    animal('horse', 1, [2, 6], GRASS), animal('llama', 8, [4, 4], GRASS),
  ]),
  swamp: Object.freeze([...FARM, animal('frog', 10, [2, 5], null, null), slime]),
  mangrove_swamp: Object.freeze([animal('frog', 10, [2, 5], null, null), animal('tropicalfish', 25, [3, 5], WATER, null, Medium.WATER), slime]),
  cherry_grove: Object.freeze([animal('pig', 10, [1, 3], GRASS), animal('rabbit', 2, [2, 6], RABBIT_GROUND), animal('sheep', 2, [2, 4], GRASS)]),
  mushroom_fields: Object.freeze([animal('mooshroom', 8, [4, 8], null, 9)]),
  beach: Object.freeze([animal('turtle', 8, [2, 6], SAND)]),
  stony_peaks: Object.freeze([]),
  lush_caves: Object.freeze([]),
  dripstone_caves: Object.freeze([]),
  // Sulfur cubes (Mojang bedrock-samples 1.26.60.5, spawn_rules/sulfur_cube.json): weight 150,
  // herds of 2 to 4, any light, on the surface or underground, only where the biome is sulfur
  // caves. They are animals (their family is animal), so like the other animals they are kept.
  sulfur_caves: Object.freeze([animal('sulfur_cube', 150, [2, 4], null, null)]),
  ice_caves: Object.freeze([frostbite, stray]),
  // Dappled Forest (Gumdum, 2026-12-09), as the minecraft.wiki lists its Bedrock spawns: sheep 12
  // (2 to 3), chickens 10 (2 to 4), pigs 10 (1 to 3), and cows 8 (2 to 3), the farm animals in
  // their cold colours; foxes 4 (2 to 4) and rabbits 4 (2 to 4).
  dappled_forest: Object.freeze([...FARM, animal('fox', 4, [2, 4], null), animal('rabbit', 4, [2, 4], RABBIT_GROUND)]),
  // Pale Garden: no animal spawns there in the game. The Creaking comes from its tree's heart.
  pale_garden: Object.freeze([]),
});

// The home island is a Plains island.
export function wildlifeThemeOf(themeId) {
  return themeId === 'home' ? 'plains' : themeId;
}

export function wildlifeOf(themeId) {
  return WILDLIFE_BY_THEME[wildlifeThemeOf(themeId)] ?? [];
}

// Every type any island tops up, for adapters that count animals.
export function wildlifeTypes() {
  return [...new Set(Object.values(WILDLIFE_BY_THEME).flatMap(entries => entries.map(entry => entry.type)))];
}

// The island a spot belongs to: the one whose centre is nearest across the ground, at any height.
export function islandOwningSpot(position, archipelagoCenter, islands) {
  let best = null;
  let bestDistance = Infinity;
  for (const island of islands) {
    const distance = Math.hypot(position.x - (archipelagoCenter.x + island.offset.dx), position.z - (archipelagoCenter.z + island.offset.dz));
    if (distance < bestDistance) {
      best = island;
      bestDistance = distance;
    }
  }
  return best;
}

export function isDaylight(timeOfDay) {
  const time = ((Number(timeOfDay) % 24000) + 24000) % 24000;
  return time >= WILDLIFE.daylight.from || time < WILDLIFE.daylight.to;
}

// How many of an island's own kinds of animal are here, by medium, from the types of the animals
// found in its area.
export function presentOn(themeId, typeIds) {
  const present = { [Medium.LAND]: 0, [Medium.WATER]: 0, [Medium.MONSTER]: 0 };
  const media = new Map(wildlifeOf(themeId).map(entry => [entry.type, entry.medium]));
  for (const typeId of typeIds) {
    const medium = media.get(typeId);
    if (medium) {
      present[medium] += 1;
    }
  }
  return present;
}

function standsOn(entry, groundTypeId) {
  if (entry.medium === Medium.WATER) {
    return WATER.includes(groundTypeId);
  }
  if (WATER.includes(groundTypeId) || groundTypeId === 'minecraft:lava' || groundTypeId === 'minecraft:flowing_lava') {
    return false;
  }
  return entry.ground === null || entry.ground.includes(groundTypeId);
}

function bright(entry, { daytime, light }) {
  if (entry.maxLight !== undefined) {
    return !daytime || (light !== null && light !== undefined && light <= entry.maxLight);
  }
  if (entry.minLight === null) {
    return true;
  }
  return daytime && (light === null || light === undefined || light >= entry.minLight);
}

// What to add on a spot of an island, or null: one of the island's animals that can stand on this
// ground in this light, picked by Mojang's weights, in a herd no bigger than the room left.
// `light` is the light where the animal would stand and `y` its height (each null when unknown).
export function herdFor({ themeId, groundTypeId, daytime, light = null, y = null, present, random }) {
  const roomFor = medium => WILDLIFE.cap[medium] - (present?.[medium] ?? 0);
  const high = entry => !entry.height || (y !== null && y >= entry.height.min && y <= entry.height.max);
  const candidates = wildlifeOf(themeId).filter(entry => roomFor(entry.medium) > 0 && standsOn(entry, groundTypeId) && bright(entry, { daytime, light }) && high(entry));
  const total = candidates.reduce((sum, entry) => sum + entry.weight, 0);
  if (!total) {
    return null;
  }
  let roll = random.next() * total;
  const entry = candidates.find(candidate => (roll -= candidate.weight) < 0) ?? candidates[candidates.length - 1];
  const room = roomFor(entry.medium);
  const theme = wildlifeThemeOf(themeId);
  const event = entry.type === 'minecraft:wolf' ? WOLF_EVENTS[theme] : entry.type === 'minecraft:frog' ? FROG_EVENTS[theme] : undefined;
  const climate = FARM_ANIMALS.has(entry.type)
    ? (WARM_FARM_THEMES.has(theme) ? 'warm' : COLD_FARM_THEMES.has(theme) ? 'cold' : null)
    : null;
  return Object.freeze({
    type: entry.type,
    medium: entry.medium,
    persistent: entry.persistent,
    count: Math.min(room, random.int(entry.herd[0], entry.herd[1])),
    ...(event ? { event } : {}),
    ...(climate ? { properties: Object.freeze({ [CLIMATE_PROPERTY]: climate }) } : {}),
  });
}
