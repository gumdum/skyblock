// The expedition catalog: every structure a gate on Expedition Island can lead to, how it is
// made, and what opens its gate. The void world generates no structures, so each one is built on
// demand as a private instance for one party. GATE_ORDER fixes every gate's place on the island,
// including gates for later releases, so a new release never moves an existing gate.

import { NATURAL_GROUND, NATURAL_ROCK } from './expedition-ground.js';

export const ExpeditionKind = Object.freeze({
  JIGSAW: 'jigsaw', // Bedrock's own structure, placed with placeJigsawStructure
  FEATURE: 'feature', // Bedrock's own feature, placed with placeFeature
  BUILT: 'built', // our own blueprint
});

export const UnlockRule = Object.freeze({
  TIER_OPEN: 'tier_open', // the challenge tier is open
  TIER_COUNT: 'tier_count', // at least `count` challenges of the tier are done
  TIER_RANK: 'tier_rank', // the player ranked up the tier (every challenge done, levels paid)
});

const tierOpen = tier => Object.freeze({ rule: UnlockRule.TIER_OPEN, tier });
const tierCount = (tier, count) => Object.freeze({ rule: UnlockRule.TIER_COUNT, tier, count });
const tierRank = tier => Object.freeze({ rule: UnlockRule.TIER_RANK, tier });

// Every gate, in island order: four sides of four gates (north, east, south, west, each from
// left to right as you face it from the middle). Later releases fill in the remaining ids.
export const GATE_ORDER = Object.freeze([
  'village', 'ruined_portal', 'dungeon', 'mineshaft',
  'amethyst_geode', 'camp', 'pillager_outpost', 'shipwreck',
  'desert_temple', 'jungle_temple', 'trail_ruins', 'trial_chamber',
  'monument', 'mansion', 'stronghold', 'ancient_city',
]);

// Which wild mobs an expedition lets in (Gumdum, 2026-12-04: nothing spawns in an expedition but
// the mobs that belong to it). NONE: no wild mobs at all. SPAWNER_MONSTERS: monsters stay, because
// the structure's own spawners make them (trial spawners, the dungeon's spawner), but no animals
// or bats.
export const WildMobs = Object.freeze({ NONE: 'none', SPAWNER_MONSTERS: 'spawner_monsters' });

// A wandering trader and its llamas come looking for a player wherever they are, on the game's own
// schedule rather than by spawning, so they are turned away from every expedition whatever brought
// them, even one already there (Gumdum, 2026-12-05: one turned up on the geode's grass).
export const UNINVITED_VISITORS = Object.freeze(['minecraft:wandering_trader', 'minecraft:trader_llama']);
export function isUninvitedVisitor({ typeId, ours }) {
  return ours !== true && UNINVITED_VISITORS.includes(typeId);
}

// Whether a mob that just appeared in an expedition is removed at once. Only living mobs that
// spawned there count: never items, arrows, armour stands, mobs that walked or loaded in, mobs a
// player bred, the expedition's own mobs, or the kinds it keeps (`keepsMobs`: the village's iron
// golems and cats, so an iron farm there works). Uninvited visitors (above) always go.
export function removesSpawnedMob(expedition, { isMob, isMonster, ours, cause, typeId }) {
  if (expedition && isUninvitedVisitor({ typeId, ours })) {
    return true;
  }
  if (!expedition || isMob !== true || ours === true || cause !== 'Spawned') {
    return false;
  }
  if (typeId && expedition.keepsMobs?.includes(typeId)) {
    return false;
  }
  return expedition.wildMobs === WildMobs.SPAWNER_MONSTERS ? isMonster !== true : true;
}

// `design` counts how an expedition is made: a copy built from an older design than its
// expedition's now is cleared at the next startup and its team released, so their next trip
// builds the new one (instance-pool.js isOutdatedDesign). Design 2 is the game's own structure
// copied exactly (Gumdum, 2026-12-07: "they copy the game image exactly: except for village which
// i've already approved").
const COPIED = 2;

function expedition(id, title, kind, unlock, details) {
  return Object.freeze({ id, title, kind, unlock, design: 1, ...details });
}

const { JIGSAW, BUILT } = ExpeditionKind;

// The expeditions this release builds. gateBlock frames the gate; veil fills its opening. Every gate
// opens only once a whole challenge tier is done (Gumdum, 2026-12-04: the full Sprout title, and so on),
// not when the next tier opens.
export const EXPEDITIONS = Object.freeze([
  expedition('village', 'Village', BUILT, tierRank('settler'), {
    blurb: 'A plains village, laid out differently in every copy: a fountain, paths, a library, a smithy, houses for nine villagers with their beds and workstations, fields, an animal pen, and an iron golem. Trade for emeralds, then take villagers home from the exit pad: two at a time, each for 64 emeralds, 1 diamond, and 10 levels.',
    gateBlock: 'minecraft:oak_log', veil: 'minecraft:lime_stained_glass',
    keepsMobs: Object.freeze(['minecraft:iron_golem', 'minecraft:cat']),
    // Monsters spawn in its dark corners as anywhere else (Gumdum, 2026-12-06: "there should be
    // mobs that spawn in any dark area as normal"); wild animals and bats still do not.
    wildMobs: WildMobs.SPAWNER_MONSTERS,
    // Its farmland, and the dirt it turns into when trampled, are ground like the grass round them:
    // locked in every expedition (see expedition-ground.js), so the Village is no dirt mine.
    takesVillagersHome: true,
  }),
  expedition('ruined_portal', 'Ruined Portal', BUILT, tierRank('sprout'), {
    blurb: 'A real ruined portal, copied from the game, on the forest floor: the broken obsidian frame with its crying obsidian, netherrack and magma round it, gold blocks, lava, and a chest worth looting.',
    gateBlock: 'minecraft:crying_obsidian', veil: 'minecraft:magenta_stained_glass',
    lockedBlocks: NATURAL_GROUND,
    design: COPIED,
  }),
  expedition('dungeon', 'Dungeon', BUILT, tierRank('sprout'), {
    blurb: 'A mossy room floating in the void, with a monster spawner: break in, take the loot, and build a mob farm round it.',
    gateBlock: 'minecraft:mossy_cobblestone', veil: 'minecraft:gray_stained_glass',
    wildMobs: WildMobs.SPAWNER_MONSTERS,
  }),
  expedition('amethyst_geode', 'Amethyst Geode', BUILT, tierRank('sprout'), {
    blurb: 'A hollow geode deep under a hill: calcite, amethyst, and budding amethyst with full amethyst clusters growing on it. Take the stairs down.',
    gateBlock: 'minecraft:amethyst_block', veil: 'minecraft:purple_stained_glass',
  }),
  // The igloo keeps the camp's id (Gumdum, 2026-12-07: the camp, which the game does not make,
  // became the game's igloo), so its gate and everyone's progress stay where they were.
  expedition('camp', 'Igloo', BUILT, tierRank('sprout'), {
    blurb: 'A real igloo, copied from the game, on the snowy plains: a bed, a furnace, and under the carpet a long ladder down to a hidden basement, with a brewing stand, a chest, and a villager and a zombie villager behind iron bars. Cure the zombie villager to make it a villager again.',
    gateBlock: 'minecraft:packed_ice', veil: 'minecraft:brown_stained_glass',
    lockedBlocks: NATURAL_GROUND,
    design: COPIED,
  }),
  expedition('trail_ruins', 'Trail Ruins', JIGSAW, tierRank('settler'), {
    blurb: 'Real trail ruins under a hill. Bring a brush for the suspicious gravel.',
    gateBlock: 'minecraft:hardened_clay', veil: 'minecraft:orange_stained_glass',
    structure: 'minecraft:trail_ruins',
  }),
  expedition('mineshaft', 'Mineshaft', BUILT, tierRank('settler'), {
    blurb: 'A real abandoned mineshaft, copied from the game, deep in the deepslate under the plains: oak-framed tunnels on four levels, rails, nine chest minecarts of loot, four cave spider spawners in their cobwebs, ore in the walls, and pools of lava. Bring torches: monsters come in the dark.',
    gateBlock: 'minecraft:oak_planks', veil: 'minecraft:yellow_stained_glass',
    wildMobs: WildMobs.SPAWNER_MONSTERS,
    // Its rock is locked like ground (Gumdum, 2026-12-05: nobody carries home stone they did not
    // earn), so the Mineshaft is no quarry; its ore is there to take.
    lockedBlocks: NATURAL_ROCK,
    design: COPIED,
  }),
  expedition('pillager_outpost', 'Pillager Outpost', BUILT, tierRank('builder'), {
    blurb: 'A real plains pillager outpost, copied from the game: the watchtower on its hillside, a tent, an allay and an iron golem in their cages, and the captain on the top floor with the loot. Pillagers keep coming while you are there.',
    gateBlock: 'minecraft:dark_oak_log', veil: 'minecraft:black_stained_glass',
    // A copy of the game's own outpost on its real ground (see blueprints/outpost.js): the stone
    // and ore under the grass are locked like the grass.
    lockedBlocks: NATURAL_GROUND,
    design: COPIED,
  }),
  // Down a tier to Settler (Gumdum, 2026-12-08: "drop the shipwreck down a tier").
  expedition('shipwreck', 'Shipwreck', BUILT, tierRank('settler'), {
    blurb: 'A real shipwreck, copied from the game: the stern of a wrecked ship on a warm ocean coral reef 20 blocks down, with every kind of coral, sea pickles, kelp, tropical fish, pufferfish, dolphins, and sea turtles, and drowned in the dark. Treasure in the hold, and a treasure map in the captain\'s cabin that leads to a chest buried in the sea floor. Bring water breathing.',
    gateBlock: 'minecraft:spruce_planks', veil: 'minecraft:light_blue_stained_glass',
    lockedBlocks: NATURAL_GROUND,
    design: COPIED,
  }),
  expedition('desert_temple', 'Desert Temple', BUILT, tierRank('builder'), {
    blurb: 'A real desert temple, copied from the game, half sunk in the sand. Under the blue terracotta in the hall a shaft drops into a hidden chamber with four chests, and a pressure plate on nine TNT waits at the bottom. Bring a brush for the suspicious sand in its hidden rooms.',
    gateBlock: 'minecraft:chiseled_sandstone', veil: 'minecraft:blue_stained_glass',
    lockedBlocks: NATURAL_GROUND,
    design: COPIED,
  }),
  expedition('jungle_temple', 'Jungle Temple', BUILT, tierRank('builder'), {
    blurb: 'A real jungle temple, copied from the game, on a jungle hillside. Down the stairs, a tripwire fires a dispenser of arrows by one chest, and a puzzle of three levers guards the other.',
    gateBlock: 'minecraft:jungle_log', veil: 'minecraft:cyan_stained_glass',
    lockedBlocks: NATURAL_GROUND,
    design: COPIED,
  }),
  expedition('trial_chamber', 'Trial Chamber', JIGSAW, tierRank('builder'), {
    blurb: 'A real trial chamber deep in stone: trial spawners, vaults, and the breeze.',
    gateBlock: 'minecraft:tuff_bricks', veil: 'minecraft:light_gray_stained_glass',
    structure: 'minecraft:trial_chambers',
    wildMobs: WildMobs.SPAWNER_MONSTERS,
  }),
  expedition('monument', 'Ocean Monument', BUILT, tierRank('master'), {
    blurb: 'A real ocean monument, copied from the game, on the sea floor 22 blocks down, with the open sea round it. Three elder guardians keep it, guardians keep coming while you are there, wet sponges fill its sponge rooms, and eight gold blocks wait in its core. You arrive on a deck on the surface. Bring water breathing.',
    gateBlock: 'minecraft:prismarine_bricks', veil: 'minecraft:white_stained_glass',
    lockedBlocks: NATURAL_GROUND,
    design: COPIED,
  }),
  expedition('mansion', 'Woodland Mansion', BUILT, tierRank('master'), {
    blurb: 'A real woodland mansion, copied from the game, deep in the dark forest: three floors of rooms on a cobblestone foundation, red-carpet halls, a storage room, and the allium room. Ten vindicators and two evokers keep it, and five chests hold its loot. Evokers summon vexes and drop a Totem of Undying.',
    gateBlock: 'minecraft:dark_oak_planks', veil: 'minecraft:brown_stained_glass',
    lockedBlocks: NATURAL_GROUND,
    design: COPIED,
  }),
  expedition('stronghold', 'Stronghold', BUILT, tierRank('master'), {
    blurb: 'A real stronghold, copied from the game: the End portal room with its silverfish spawner, a two-storey library with its chests, and the corridors between, with silverfish hiding in the bricks. Bring Eyes of Ender to open the End.',
    gateBlock: 'minecraft:stone_bricks', veil: 'minecraft:green_stained_glass',
    // Its own spawner's silverfish stay, as in the game.
    wildMobs: WildMobs.SPAWNER_MONSTERS,
    lockedBlocks: NATURAL_GROUND,
    design: COPIED,
  }),
  // The last gate (Gumdum, 2026-12-09: "make the last expedition ... find an ancient city. Allow
  // for one level of mining like we did in the mineshaft"): its rock is locked as the Mineshaft's
  // is, and the ore in it is there to take. Nothing wild spawns in the deep dark; the warden its
  // shriekers summon is its own.
  expedition('ancient_city', 'Ancient City', BUILT, tierRank('master'), {
    blurb: 'A real ancient city, copied from the game, deep in the dark under the deepslate: the great portal frame of reinforced deepslate, halls and towers of deepslate bricks, soul lanterns, and sculk everywhere, with its catalysts, sensors, and shriekers. Seventeen chests hold its loot. Move quietly: make too much noise near the shriekers and they summon the Warden. The rock cannot be mined; the ore in it can.',
    gateBlock: 'minecraft:reinforced_deepslate', veil: 'minecraft:cyan_stained_glass',
    keepsMobs: Object.freeze(['minecraft:warden']),
    lockedBlocks: NATURAL_ROCK,
    design: COPIED,
  }),
]);

export function findExpedition(id) {
  return EXPEDITIONS.find(entry => entry.id === id) ?? null;
}

export { tierOpen, tierCount, tierRank };
