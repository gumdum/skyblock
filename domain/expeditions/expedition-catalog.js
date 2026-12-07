// The expedition catalog: every structure a gate on Expedition Island can lead to, how it is
// made, and what opens its gate. The void world generates no structures, so each one is built on
// demand as a private instance for one party. GATE_ORDER fixes every gate's place on the island,
// including gates for later releases, so a new release never moves an existing gate.

import { NATURAL_GROUND } from './expedition-ground.js';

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

function expedition(id, title, kind, unlock, details) {
  return Object.freeze({ id, title, kind, unlock, ...details });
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
    blurb: 'A broken Nether portal on a scrap of netherrack: obsidian, gold, lava, and a chest worth looting.',
    gateBlock: 'minecraft:crying_obsidian', veil: 'minecraft:magenta_stained_glass',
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
  expedition('camp', 'Camp', BUILT, tierRank('sprout'), {
    blurb: 'An abandoned camp in the woods, with a chest left behind.',
    gateBlock: 'minecraft:spruce_log', veil: 'minecraft:brown_stained_glass',
  }),
  expedition('trail_ruins', 'Trail Ruins', JIGSAW, tierRank('settler'), {
    blurb: 'Real trail ruins under a hill. Bring a brush for the suspicious gravel.',
    gateBlock: 'minecraft:hardened_clay', veil: 'minecraft:orange_stained_glass',
    structure: 'minecraft:trail_ruins',
  }),
  expedition('mineshaft', 'Mineshaft', BUILT, tierRank('settler'), {
    blurb: 'An abandoned mine cut through stone: tunnels that branch and turn, rails, chest minecarts of loot, ore in the walls, and a cave spider spawner in a nest of cobwebs.',
    gateBlock: 'minecraft:oak_planks', veil: 'minecraft:yellow_stained_glass',
    wildMobs: WildMobs.SPAWNER_MONSTERS,
    // Its stone floor, walls, and ceilings are locked like ground (Gumdum, 2026-12-05: nobody carries
    // home stone they did not earn), so the Mineshaft is no cobblestone quarry; its ore is there to take.
    lockedBlocks: Object.freeze(['minecraft:stone']),
  }),
  expedition('pillager_outpost', 'Pillager Outpost', BUILT, tierRank('builder'), {
    blurb: 'A real plains pillager outpost, copied from the game: the watchtower on its hillside, a tent, an allay and an iron golem in their cages, and the captain on the top floor with the loot. Pillagers keep coming while you are there.',
    gateBlock: 'minecraft:dark_oak_log', veil: 'minecraft:black_stained_glass',
    // A copy of the game's own outpost on its real ground (see blueprints/outpost.js): the stone
    // and ore under the grass are locked like the grass.
    lockedBlocks: NATURAL_GROUND,
  }),
  expedition('shipwreck', 'Shipwreck', BUILT, tierRank('builder'), {
    blurb: 'A wrecked ship beached on a sandy island: supplies in the bow, treasure in the hold, and a treasure map in the captain\'s cabin. The map leads to a chest buried in the sand.',
    gateBlock: 'minecraft:spruce_planks', veil: 'minecraft:light_blue_stained_glass',
  }),
  expedition('desert_temple', 'Desert Temple', BUILT, tierRank('builder'), {
    blurb: 'A sandstone temple in the desert. Under the blue terracotta in the hall a shaft drops into a hidden chamber with four chests, and a pressure plate on nine TNT waits at the bottom.',
    gateBlock: 'minecraft:chiseled_sandstone', veil: 'minecraft:blue_stained_glass',
  }),
  expedition('jungle_temple', 'Jungle Temple', BUILT, tierRank('builder'), {
    blurb: 'A mossy temple in a jungle clearing. Down the stairs, a tripwire guards a chest with a dispenser of arrows, and of three levers only one opens the iron door to the second chest.',
    gateBlock: 'minecraft:jungle_log', veil: 'minecraft:cyan_stained_glass',
  }),
  expedition('trial_chamber', 'Trial Chamber', JIGSAW, tierRank('builder'), {
    blurb: 'A real trial chamber deep in stone: trial spawners, vaults, and the breeze.',
    gateBlock: 'minecraft:tuff_bricks', veil: 'minecraft:light_gray_stained_glass',
    structure: 'minecraft:trial_chambers',
    wildMobs: WildMobs.SPAWNER_MONSTERS,
  }),
  expedition('monument', 'Ocean Monument', BUILT, tierRank('master'), {
    blurb: 'A prismarine monument on the floor of a deep lagoon, ringed by a coral reef with kelp, sea pickles, tropical fish, pufferfish, and dolphins, and turtles on the beach. Three elder guardians keep it, guardians keep coming while you are there, the west wing is full of wet sponges, and eight gold blocks wait in its dark core. Bring water breathing.',
    gateBlock: 'minecraft:prismarine_bricks', veil: 'minecraft:white_stained_glass',
  }),
  expedition('stronghold', 'Stronghold', BUILT, tierRank('master'), {
    blurb: 'The End portal room and a library. Bring Eyes of Ender to open the End.',
    gateBlock: 'minecraft:stone_bricks', veil: 'minecraft:green_stained_glass',
  }),
]);

export function findExpedition(id) {
  return EXPEDITIONS.find(entry => entry.id === id) ?? null;
}

export { tierOpen, tierCount, tierRank };
