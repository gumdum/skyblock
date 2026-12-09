// Catalog of island themes. Scripts cannot change real biome data, so a theme is the look,
// resources, and animals of a biome built from blocks, trees, and signature mobs.

const M = id => `minecraft:${id}`;

const FLOWERS = [M('dandelion'), M('poppy'), M('cornflower'), M('oxeye_daisy'), M('azure_bluet'), M('allium')];

export const HOME_THEME = Object.freeze({
  id: 'home',
  name: 'Home Island',
  radius: [4, 5],
  depth: 0.9,
  surface: M('grass_block'),
  subsurface: M('dirt'),
  core: M('dirt'),
  trees: [{ kind: 'oak', count: [1, 1], placement: 'centre' }],
  scatter: [],
  pools: [],
  mobs: [],
  provides: ['sapling:oak'],
  // Gumdum, 2026-12-07: "Welcome to Gumdum.com Skyblock!" on a sign. The second sign ("To get
  // water and lava bridge out to an island!") gave way the same day to a chest beside it: "give
  // new runs a chest on the island ... put in a single bucket with lava in it and 1 block of ice
  // so that they can create a cobble generator" (the ice, broken over ground, leaves water).
  // Gumdum, 2026-12-08: "add another sign ... next to the gumdum.com one. Add GumdumSkyblock as
  // friend" (the server's friend account, the way into the server from a console).
  signs: Object.freeze(['Welcome to\nGumdum.com\nSkyblock!', 'Add\nGumdumSkyblock\nas friend']),
  chest: Object.freeze([
    Object.freeze({ item: M('lava_bucket'), amount: 1 }),
    Object.freeze({ item: M('ice'), amount: 1 }),
  ]),
});

// ring: 'inner' themes always sit in the inner ring because a bare start depends on them.
export const BIOME_THEMES = Object.freeze([
  {
    id: 'plains', name: 'Plains', ring: 'any', radius: [8, 11], depth: 0.8,
    surface: M('grass_block'), subsurface: M('dirt'), core: M('stone'),
    trees: [{ kind: 'oak', count: [0, 1] }],
    scatter: [{ blocks: [M('short_grass')], density: 0.25 }, { blocks: FLOWERS, density: 0.08 }],
    mobs: [{ type: M('horse'), count: [1, 2] }, { type: M('cow'), count: [1, 2] }, { type: M('sheep'), count: [1, 2] }],
    provides: ['flowers', 'wheat_seeds'],
  },
  {
    id: 'meadow', name: 'Meadow', ring: 'any', radius: [7, 10], depth: 0.8,
    surface: M('grass_block'), subsurface: M('dirt'), core: M('calcite'),
    trees: [{ kind: 'birch', count: [0, 1] }],
    blocks: [{ block: M('bee_nest'), count: [1, 1] }],
    scatter: [{ blocks: [M('tall_grass'), M('short_grass')], density: 0.2 }, { blocks: FLOWERS, density: 0.2 }],
    mobs: [{ type: M('bee'), count: [2, 3] }, { type: M('rabbit'), count: [1, 2] }],
    provides: ['flowers', 'bees'],
  },
  {
    id: 'oak_forest', name: 'Oak Forest', ring: 'inner', radius: [9, 12], depth: 0.9,
    surface: M('grass_block'), subsurface: M('dirt'), core: M('stone'),
    ores: [{ block: M('coal_ore'), count: [4, 7] }],
    trees: [{ kind: 'oak', count: [3, 5] }],
    scatter: [{ blocks: [M('short_grass'), M('fern')], density: 0.15 }, { blocks: [M('brown_mushroom')], density: 0.02 }],
    mobs: [{ type: M('pig'), count: [1, 2] }, { type: M('chicken'), count: [2, 3] }],
    provides: ['sapling:oak', 'apples', 'coal'],
  },
  {
    id: 'birch_forest', name: 'Birch Forest', ring: 'any', radius: [8, 11], depth: 0.85,
    surface: M('grass_block'), subsurface: M('dirt'), core: M('stone'),
    trees: [{ kind: 'birch', count: [3, 4] }],
    scatter: [{ blocks: [M('short_grass')], density: 0.15 }, { blocks: [M('lily_of_the_valley'), M('allium')], density: 0.05 }],
    mobs: [{ type: M('cow'), count: [1, 2] }],
    provides: ['sapling:birch'],
  },
  {
    id: 'dark_forest', name: 'Dark Forest', ring: 'any', radius: [9, 12], depth: 0.9,
    surface: M('grass_block'), subsurface: M('dirt'), core: M('stone'),
    trees: [{ kind: 'dark_oak', count: [2, 3] }, { kind: 'huge_red_mushroom', count: [0, 1] }],
    scatter: [{ blocks: [M('red_mushroom'), M('brown_mushroom')], density: 0.05 }, { blocks: [M('short_grass')], density: 0.1 }],
    mobs: [{ type: M('rabbit'), count: [1, 2] }],
    provides: ['sapling:dark_oak', 'mushrooms'],
  },
  {
    id: 'taiga', name: 'Taiga', ring: 'any', radius: [8, 11], depth: 0.9,
    surface: M('podzol'), subsurface: M('dirt'), core: M('stone'),
    surfaceMix: [{ block: M('grass_block'), weight: 3 }, { block: M('podzol'), weight: 2 }, { block: M('coarse_dirt'), weight: 1 }],
    trees: [{ kind: 'spruce', count: [3, 4] }],
    scatter: [{ blocks: [M('fern'), M('large_fern')], density: 0.12 }, { blocks: [M('sweet_berry_bush')], density: 0.05 }],
    mobs: [{ type: M('fox'), count: [1, 2] }, { type: M('wolf'), count: [1, 1] }],
    provides: ['sapling:spruce', 'sweet_berries'],
  },
  {
    id: 'snowy_tundra', name: 'Snowy Tundra', ring: 'any', radius: [8, 11], depth: 0.85,
    surface: M('grass_block'), subsurface: M('dirt'), core: M('stone'),
    cover: M('snow_layer'),
    patches: [{ block: M('ice'), count: [4, 7] }, { block: M('snow'), count: [3, 5] }],
    pools: [{ liquid: M('water'), size: [2, 3], rim: M('dirt') }],
    trees: [{ kind: 'spruce', count: [1, 2] }],
    scatter: [],
    mobs: [{ type: M('rabbit'), count: [2, 3] }, { type: M('frog'), count: [2, 2], event: 'spawn_cold' }],
    provides: ['ice', 'snow', 'sapling:spruce', 'water'],
  },
  {
    id: 'ice_spikes', name: 'Ice Spikes', ring: 'any', radius: [7, 10], depth: 0.8,
    surface: M('snow'), subsurface: M('snow'), core: M('packed_ice'),
    spikes: { block: M('packed_ice'), count: [2, 4], height: [4, 9] },
    patches: [{ block: M('ice'), count: [3, 5] }, { block: M('blue_ice'), count: [1, 2] }],
    trees: [], scatter: [],
    mobs: [{ type: M('rabbit'), count: [1, 2] }],
    provides: ['ice', 'packed_ice', 'snow'],
  },
  {
    id: 'desert', name: 'Desert', ring: 'any', radius: [9, 12], depth: 0.85,
    surface: M('sand'), subsurface: M('sand'), core: M('sandstone'),
    pools: [{ liquid: M('water'), size: [2, 2], rim: M('sandstone') }],
    trees: [],
    scatter: [{ blocks: [M('cactus')], density: 0.04, spaced: true }, { blocks: [M('deadbush')], density: 0.05 }],
    mobs: [{ type: M('camel'), count: [1, 1] }, { type: M('rabbit'), count: [1, 2] }],
    provides: ['sand', 'cactus', 'water'],
  },
  {
    id: 'badlands', name: 'Badlands', ring: 'inner', radius: [9, 12], depth: 1.0,
    surface: M('red_sand'), subsurface: M('red_sand'), core: M('orange_terracotta'),
    coreBands: [M('orange_terracotta'), M('hardened_clay'), M('yellow_terracotta'), M('white_terracotta'), M('red_terracotta'), M('brown_terracotta'), M('light_gray_terracotta')],
    ores: [{ block: M('gold_ore'), count: [4, 7] }],
    pools: [{ liquid: M('lava'), size: [2, 2], rim: M('hardened_clay') }],
    trees: [],
    scatter: [{ blocks: [M('deadbush')], density: 0.04 }, { blocks: [M('cactus')], density: 0.02, spaced: true }],
    mobs: [{ type: M('armadillo'), count: [1, 2] }],
    provides: ['lava', 'red_sand', 'gold', 'terracotta'],
  },
  {
    id: 'jungle', name: 'Jungle', ring: 'any', radius: [9, 12], depth: 0.95,
    surface: M('grass_block'), subsurface: M('dirt'), core: M('stone'),
    trees: [{ kind: 'jungle', count: [2, 3] }],
    blocks: [{ block: M('melon_block'), count: [2, 3] }],
    scatter: [{ blocks: [M('fern'), M('short_grass')], density: 0.25 }],
    mobs: [{ type: M('parrot'), count: [1, 2] }, { type: M('ocelot'), count: [1, 1] }],
    provides: ['sapling:jungle', 'melon'],
  },
  {
    id: 'bamboo_jungle', name: 'Bamboo Jungle', ring: 'any', radius: [8, 10], depth: 0.9,
    surface: M('grass_block'), subsurface: M('dirt'), core: M('stone'),
    surfaceMix: [{ block: M('grass_block'), weight: 3 }, { block: M('podzol'), weight: 1 }],
    trees: [{ kind: 'jungle', count: [0, 1] }],
    stalks: [{ block: M('bamboo'), count: [6, 9], height: [3, 7] }],
    scatter: [{ blocks: [M('fern')], density: 0.1 }],
    mobs: [{ type: M('panda'), count: [1, 2] }],
    provides: ['bamboo', 'sapling:jungle'],
  },
  {
    id: 'savanna', name: 'Savanna', ring: 'any', radius: [9, 12], depth: 0.85,
    surface: M('grass_block'), subsurface: M('dirt'), core: M('stone'),
    surfaceMix: [{ block: M('grass_block'), weight: 4 }, { block: M('coarse_dirt'), weight: 1 }],
    trees: [{ kind: 'acacia', count: [2, 3] }],
    scatter: [{ blocks: [M('tall_grass'), M('short_grass')], density: 0.25 }],
    mobs: [{ type: M('llama'), count: [1, 2] }, { type: M('horse'), count: [1, 1] }, { type: M('armadillo'), count: [1, 2] }],
    provides: ['sapling:acacia'],
  },
  {
    id: 'swamp', name: 'Swamp', ring: 'any', radius: [9, 12], depth: 0.8,
    surface: M('grass_block'), subsurface: M('dirt'), core: M('clay'),
    pools: [{ liquid: M('water'), size: [3, 5], rim: M('dirt'), lily: true }],
    trees: [{ kind: 'oak', count: [1, 2] }],
    scatter: [{ blocks: [M('blue_orchid')], density: 0.05 }, { blocks: [M('short_grass')], density: 0.1 }],
    sugarCane: true,
    mobs: [{ type: M('frog'), count: [2, 3], event: 'spawn_temperate' }, { type: M('squid'), count: [1, 2], inPool: true }],
    provides: ['water', 'clay', 'sugar_cane', 'lily_pad'],
  },
  {
    id: 'mangrove_swamp', name: 'Mangrove Swamp', ring: 'any', radius: [8, 11], depth: 0.85,
    surface: M('mud'), subsurface: M('mud'), core: M('dirt'),
    pools: [{ liquid: M('water'), size: [2, 4], rim: M('mud') }],
    trees: [{ kind: 'mangrove', count: [2, 3] }],
    scatter: [],
    mobs: [{ type: M('frog'), count: [2, 2], event: 'spawn_warm' }],
    provides: ['sapling:mangrove', 'mud', 'water'],
  },
  {
    id: 'cherry_grove', name: 'Cherry Grove', ring: 'any', radius: [8, 11], depth: 0.85,
    surface: M('grass_block'), subsurface: M('dirt'), core: M('stone'),
    trees: [{ kind: 'cherry', count: [2, 3] }],
    scatter: [{ blocks: [M('pink_petals')], density: 0.25 }],
    mobs: [{ type: M('sheep'), count: [1, 2] }],
    provides: ['sapling:cherry'],
  },
  {
    id: 'mushroom_fields', name: 'Mushroom Fields', ring: 'any', radius: [8, 11], depth: 0.9,
    surface: M('mycelium'), subsurface: M('dirt'), core: M('stone'),
    trees: [{ kind: 'huge_red_mushroom', count: [1, 1] }, { kind: 'huge_brown_mushroom', count: [1, 1] }],
    scatter: [{ blocks: [M('red_mushroom'), M('brown_mushroom')], density: 0.08 }],
    mobs: [{ type: M('mooshroom'), count: [2, 2] }],
    provides: ['mycelium', 'mushrooms'],
  },
  {
    id: 'beach', name: 'Beach', ring: 'inner', radius: [8, 11], depth: 0.75,
    surface: M('sand'), subsurface: M('sand'), core: M('sandstone'),
    patches: [{ block: M('clay'), count: [3, 5] }, { block: M('gravel'), count: [3, 5] }],
    pools: [{ liquid: M('water'), size: [3, 4], rim: M('sand') }],
    trees: [],
    scatter: [],
    sugarCane: true,
    mobs: [{ type: M('turtle'), count: [2, 2] }, { type: M('cod'), count: [1, 2], inPool: true }, { type: M('salmon'), count: [1, 1], inPool: true }],
    provides: ['sand', 'water', 'sugar_cane', 'clay', 'gravel'],
  },
  {
    id: 'stony_peaks', name: 'Stony Peaks', ring: 'inner', radius: [9, 12], depth: 1.1,
    surface: M('stone'), subsurface: M('stone'), core: M('stone'),
    surfaceMix: [{ block: M('stone'), weight: 5 }, { block: M('andesite'), weight: 2 }, { block: M('gravel'), weight: 1 }, { block: M('calcite'), weight: 1 }],
    ores: [
      { block: M('iron_ore'), count: [10, 14], exposed: 3 },
      { block: M('coal_ore'), count: [8, 12], exposed: 2 },
      { block: M('copper_ore'), count: [5, 8] },
      { block: M('emerald_ore'), count: [1, 2] },
      { block: M('lapis_ore'), count: [2, 4] },
      { block: M('diamond_ore'), count: [1, 1] },
    ],
    peak: { height: [3, 6] },
    // Gumdum, 2026-12-08: "the stone mountain area should have about 2 levels near the bottom of
    // deepslate if not 3". The bottom three blocks of every column are deepslate, the way stone
    // gives way to deepslate deep down, and an ore that lands in them is its deepslate kind.
    deepslate: { block: M('deepslate'), layers: 3 },
    trees: [], scatter: [],
    mobs: [{ type: M('goat'), count: [1, 2] }],
    provides: ['iron', 'coal', 'copper', 'emerald', 'lapis', 'diamond', 'stone', 'deepslate'],
  },
  {
    id: 'lush_caves', name: 'Lush Caves', ring: 'any', radius: [8, 11], depth: 0.9,
    surface: M('moss_block'), subsurface: M('dirt'), core: M('stone'),
    pools: [{ liquid: M('water'), size: [2, 3], rim: M('clay') }],
    trees: [{ kind: 'azalea', count: [1, 2] }],
    scatter: [{ blocks: [M('moss_carpet')], density: 0.15 }, { blocks: [M('flowering_azalea'), M('azalea')], density: 0.05 }, { blocks: [M('big_dripleaf')], density: 0.04 }],
    mobs: [{ type: M('axolotl'), count: [2, 3], inPool: true }],
    provides: ['sapling:azalea', 'moss', 'water'],
  },
  {
    id: 'dripstone_caves', name: 'Dripstone Caves', ring: 'any', radius: [8, 11], depth: 1.0,
    surface: M('dripstone_block'), subsurface: M('stone'), core: M('stone'),
    surfaceMix: [{ block: M('dripstone_block'), weight: 3 }, { block: M('stone'), weight: 2 }, { block: M('tuff'), weight: 1 }],
    ores: [{ block: M('copper_ore'), count: [6, 9], exposed: 2 }, { block: M('iron_ore'), count: [4, 6], exposed: 1 }],
    pools: [{ liquid: M('lava'), size: [1, 1], rim: M('stone') }],
    trees: [],
    // Standing (hanging false): the block's default is a tip hanging from a ceiling, and without
    // it the spikes stood upside down (found on a throwaway, 2026-12-08).
    scatter: [{ blocks: [M('pointed_dripstone')], density: 0.08, states: { hanging: false } }],
    mobs: [],
    provides: ['lava', 'copper', 'iron', 'dripstone'],
  },
  // Gumdum, 2026-12-08: "A, full island" (Chaos Cubed, part of Bedrock since 1.26.30). The ground
  // is the biome's own: sulfur and cinnabar, as Mojang's surface builder lays them, over stone.
  // A spring sits over a geyser (magma under potent sulfur under the water, which erupts now and
  // then), with sulfur spikes around it and sulfur cubes, inside a cinnabar wall (main 0.1.24).
  // It is part of layout 2, so archipelagos laid out before it keep their 21 islands exactly where
  // they are.
  {
    id: 'sulfur_caves', name: 'Sulfur Caves', ring: 'any', radius: [8, 11], depth: 1.0, layout: 2,
    surface: M('sulfur'), subsurface: M('cinnabar'), core: M('stone'),
    surfaceMix: [{ block: M('sulfur'), weight: 4 }, { block: M('cinnabar'), weight: 3 }, { block: M('stone'), weight: 1 }],
    pools: [{ liquid: M('water'), size: [3, 5], rim: M('cinnabar'), geyser: true }],
    trees: [],
    scatter: [{ blocks: [M('sulfur_spike')], density: 0.08, states: { hanging: false } }],
    // Sulfur cubes hop off a bare edge; a cinnabar wall round the island keeps them on it.
    // They bounce over anything lower than three blocks (throwaway server, 2026-12-08).
    rim: { block: M('cinnabar_wall'), height: 3 },
    mobs: [{ type: M('sulfur_cube'), count: [2, 3] }],
    provides: ['sulfur', 'cinnabar', 'potent_sulfur', 'water'],
  },
  // Gumdum, 2026-12-08: "the Deep Freeze drop dropped, so we need a new biome" ("make sure we
  // include the mobs and whatnot on the biome like we do on the others"). Ice Caves
  // (minecraft:ice_caves, Bedrock 1.26.70). The ground is the biome's own, as Mojang's surface
  // builder lays it: bands of packed ice and calcite. Glowing ice crystals stand on the packed
  // ice only, as the game places them; patches of snow; a crevasse holds water under a crust of
  // brittle ice; icicles hang from the packed ice under the island. Some blue ice lies in the
  // ground: fed to a sulfur cube it freezes water, and with water it makes brittle ice (Gumdum:
  // "read the features too"). Its mob is the frostbite, a monster that comes in the dark
  // (island-wildlife.js), so none is placed at build; it drops the ice balls the Potion of
  // Freezing is brewed from. It is part of layout 3, so archipelagos laid out before it keep
  // their islands exactly where they are.
  {
    id: 'ice_caves', name: 'Ice Caves', ring: 'any', radius: [8, 11], depth: 1.0, layout: 3,
    surface: M('packed_ice'), subsurface: M('calcite'), core: M('packed_ice'),
    surfaceMix: [{ block: M('packed_ice'), weight: 6 }, { block: M('calcite'), weight: 4 }, { block: M('blue_ice'), weight: 1 }],
    pools: [{ liquid: M('water'), size: [3, 5], rim: M('packed_ice'), crust: M('brittle_ice') }],
    trees: [],
    // Snow blocks, not snow layers: layers melt away in this world's daylight (Snowy Tundra lost
    // 257 of 258 on a throwaway with fast ticks, 2026-12-08) and snow blocks do not.
    patches: [{ block: M('snow'), count: [8, 12] }],
    scatter: [
      { blocks: [M('ice_crystal')], density: 0.08, on: [M('packed_ice')], min: 2 },
    ],
    hanging: { block: M('icicle'), density: 0.12 },
    // "Ores generate embedded in pockets of Stone and Deepslate" (Bedrock 26.70 changelog), and
    // Gumdum, 2026-12-08: "make sure there's deepslate available on islands as well". Two
    // deepslate blocks show on top; the pockets sit in the packed ice below.
    ores: [{ block: M('deepslate'), count: [2, 2], exposed: 2 }],
    pockets: {
      count: [5, 7],
      kinds: [
        { block: M('deepslate'), ores: [M('deepslate_iron_ore'), M('deepslate_coal_ore'), M('deepslate_copper_ore')] },
        { block: M('stone'), ores: [M('iron_ore'), M('coal_ore'), M('copper_ore')] },
      ],
    },
    mobs: [],
    provides: ['packed_ice', 'calcite', 'blue_ice', 'snow', 'ice_crystal', 'brittle_ice', 'icicle', 'deepslate', 'iron', 'coal', 'copper', 'water'],
  },
  // Gumdum, 2026-12-09: "we need to add 2 biomes the autumn biome with the poplar trees, and the
  // pale oak biome". Both are part of layout 4, so archipelagos laid out before them keep their
  // islands exactly where they are, and older runs get them through an operator upgrade.
  //
  // Dappled Forest (minecraft:dappled_forest, Bedrock 26.50), the forest where it is always
  // autumn: poplars with red, orange, or yellow leaves, a few spruces, fallen poplars, leaf litter
  // and bushes over grass and coarse dirt, and brown mushrooms. Java's red shrub is not in Bedrock
  // 1.26.70.3 (the server's block names, read 2026-12-09), so the plain bush stands in for it;
  // shelf mushrooms are left off the fallen logs until their facing is checked in game. The grass
  // keeps the void world's Plains colour: a script cannot change a spot's biome. Its farm animals
  // come in their cold colours (island-wildlife.js), with foxes and rabbits, as the game spawns them.
  {
    id: 'dappled_forest', name: 'Dappled Forest', ring: 'any', radius: [9, 12], depth: 0.9, layout: 4,
    surface: M('grass_block'), subsurface: M('dirt'), core: M('stone'),
    surfaceMix: [{ block: M('grass_block'), weight: 5 }, { block: M('coarse_dirt'), weight: 1 }],
    trees: [{ kind: 'poplar', count: [2, 3] }, { kind: 'fallen_poplar', count: [1, 1] }, { kind: 'spruce', count: [0, 1] }],
    scatter: [
      { blocks: [M('leaf_litter')], density: 0.2 },
      { blocks: [M('bush')], density: 0.05 },
      { blocks: [M('short_grass')], density: 0.1 },
      { blocks: [M('brown_mushroom')], density: 0.03 },
    ],
    mobs: [{ type: M('fox'), count: [1, 2] }, { type: M('sheep'), count: [1, 2] }],
    provides: ['sapling:poplar', 'sapling:spruce', 'leaf_litter', 'bush', 'mushrooms'],
  },
  // Pale Garden (minecraft:pale_garden): pale oaks hung with pale moss over pale moss ground,
  // pale moss carpets, and eyeblossoms (they open at night). Gumdum, 2026-12-09, asked for "the
  // tree sapling mob" too: the Creaking. One pale oak holds a natural creaking heart between its
  // logs, which wakes at night and calls the Creaking out, and puts it away at dawn, as in a real
  // Pale Garden ("Creaking heart in a tree"). Nothing else lives there: the game spawns no
  // animals in the biome, so none is placed and none is topped up.
  {
    id: 'pale_garden', name: 'Pale Garden', ring: 'any', radius: [9, 12], depth: 0.9, layout: 4,
    surface: M('pale_moss_block'), subsurface: M('dirt'), core: M('stone'),
    surfaceMix: [{ block: M('pale_moss_block'), weight: 3 }, { block: M('grass_block'), weight: 2 }],
    trees: [{ kind: 'pale_oak', count: [2, 3], hearts: 1 }],
    scatter: [
      { blocks: [M('pale_moss_carpet')], density: 0.2 },
      { blocks: [M('closed_eyeblossom'), M('open_eyeblossom')], density: 0.06 },
      { blocks: [M('short_grass')], density: 0.06 },
    ],
    mobs: [],
    provides: ['sapling:pale_oak', 'pale_moss', 'pale_hanging_moss', 'eyeblossom', 'creaking_heart', 'resin'],
  },
]);

export function themeById(id) {
  if (id === HOME_THEME.id) {
    return HOME_THEME;
  }
  return BIOME_THEMES.find(theme => theme.id === id);
}
