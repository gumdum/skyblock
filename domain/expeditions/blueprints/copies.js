// The expeditions that are copies of the game's own structures (see captured.js). Each one names
// its reading and where things are in it; every spot is where it was in the generated world.
import { capturedBlueprint } from './captured.js';
import { block, fill, item, loot } from './blueprint-kit.js';
import { TREASURE_MAP_ITEM, TREASURE_MAP_LORE } from '../treasure-map.js';
import { createRandom, deriveSeed } from '../../shared/value-objects/seeded-random.js';

// A ruined portal on the forest floor: the broken obsidian frame with its crying obsidian, the
// netherrack and magma round it, gold blocks, a pocket of lava, and its chest.
export const ruinedPortal = capturedBlueprint({
  name: 'ruined_portal',
  capture: [-1691, 69, 1550],
  crop: { from: [-1712, 52, 1535], to: [-1671, 95, 1572] },
  arrival: [-1692, 69, 1561],
  exitPad: [[-1693, 68, 1564], [-1692, 68, 1564], [-1691, 68, 1564]],
  containers: [{ at: [-1692, 71, 1550], table: 'chests/ruined_portal' }],
});

// A desert pyramid half sunk in the sand: towers either side of its door facing north, the blue
// terracotta in the hall, the shaft down to the chamber with four chests and nine TNT under a
// pressure plate, and the hidden rooms of suspicious sand.
export const desertTemple = capturedBlueprint({
  name: 'desert_temple',
  capture: [250, 66, 3961],
  crop: { from: [230, 44, 3938], to: [270, 78, 3974] },
  arrival: [250, 66, 3946],
  yaw: 0,
  exitPad: [[249, 65, 3942], [250, 65, 3942], [251, 65, 3942]],
  containers: [[248, 52, 3962], [250, 52, 3960], [250, 52, 3964], [252, 52, 3962]]
    .map(at => ({ at, table: 'chests/desert_pyramid' })),
});

// A jungle pyramid of mossy cobblestone on a jungle hillside: down its stairs a tripwire fires a
// dispenser of arrows by one chest, and of three levers the right ones open the way to the other.
export const JUNGLE_DISPENSERS = Object.freeze([[-237, 68, 705], [-231, 68, 707]]);
export const JUNGLE_ARROWS = 5;
export const jungleTemple = capturedBlueprint({
  name: 'jungle_temple',
  capture: [-235, 65, 711],
  crop: { from: [-256, 56, 690], to: [-212, 100, 735] },
  arrival: [-220, 64, 695],
  yaw: 90,
  exitPad: [[-221, 63, 692], [-220, 63, 692], [-219, 63, 692]],
  containers: [[-232, 67, 707], [-231, 67, 714]].map(at => ({ at, table: 'chests/jungle_temple' })),
  items: JUNGLE_DISPENSERS.map(at => ({ at, item: 'minecraft:arrow', amount: JUNGLE_ARROWS })),
});

// An ocean monument on the sand of the sea floor, 22 blocks under the surface, with the sea round
// it: its wings, its sea lanterns, the wet sponges, the eight gold blocks in its core, and its three
// elder guardians. Players arrive on a small deck on the surface south of it.
export const MONUMENT_DECK = Object.freeze({ from: Object.freeze([724, 62, -358]), to: Object.freeze([732, 62, -353]) });
export const ELDER_GUARDIANS = Object.freeze([[746.4, 40, -417.3], [731.5, 52, -391.7], [742.8, 40, -367.6]].map(Object.freeze));
// Where its guardians were when it was read: they keep coming there.
export const GUARDIAN_SPOTS = Object.freeze([
  [704, 44, -411], [721, 38, -417], [706, 40, -400], [707, 41, -394], [731, 40, -418], [717, 45, -401],
  [711, 41, -392], [722, 49, -403], [720, 41, -394], [730, 44, -400],
].map(Object.freeze));
// Open sea round it, where fish, squid, and dolphins keep coming.
export const SEA_SPOTS = Object.freeze([
  [693, 52, -428], [727, 52, -428], [762, 52, -428], [693, 52, -392], [762, 52, -392],
  [693, 52, -358], [712, 52, -358], [745, 52, -358],
].map(Object.freeze));
export const monument = capturedBlueprint({
  name: 'monument',
  capture: [727, 64, -392],
  crop: { from: [687, 30, -433], to: [768, 67, -352] },
  arrival: [728, 63, -356],
  exitPad: [[727, 62, -354], [728, 62, -354], [729, 62, -354]],
  mobs: ELDER_GUARDIANS.map(at => ({ at, type: 'minecraft:elder_guardian' })),
  spots: { anchors: GUARDIAN_SPOTS, seaAnchors: SEA_SPOTS },
  stepsExtra: (centre, seed, at) => [fill(at(MONUMENT_DECK.from), at(MONUMENT_DECK.to), 'minecraft:polished_blackstone_bricks')],
});

// An igloo on the snowy plains (Gumdum, 2026-12-07: in place of the old camp, which the game does
// not make): the snow dome with its bed, furnace, and crafting table, and under the carpet a
// trapdoor and a long ladder down to the basement, with the brewing stand, the cauldron, the
// chest, and a villager and a zombie villager behind iron bars. The expedition keeps the camp's
// id, so the gate and everyone's progress stay where they are.
export const IGLOO_CHEST = Object.freeze([-6353, 31, 1356]);
// The brewing stand holds a splash potion of weakness, as the game's does (its first bottle slot;
// 34 is Bedrock's data value for Weakness): with a golden apple from the chest, enough to cure the
// zombie villager.
export const IGLOO_BREWING_STAND = Object.freeze([-6357, 32, 1356]);
export const WEAKNESS = Object.freeze({ item: 'minecraft:splash_potion', slot: 1, data: 34 });
export const IGLOO_PRISONERS = Object.freeze([
  Object.freeze({ at: Object.freeze([-6353.5, 31, 1361.5]), type: 'minecraft:villager_v2' }),
  Object.freeze({ at: Object.freeze([-6355.5, 31, 1361.5]), type: 'minecraft:zombie_villager_v2' }),
]);
export const igloo = capturedBlueprint({
  name: 'camp',
  capture: [-6355, 64, 1357],
  crop: { from: [-6375, 28, 1337], to: [-6336, 72, 1377] },
  arrival: [-6355, 64, 1367],
  exitPad: [[-6356, 63, 1371], [-6355, 63, 1371], [-6354, 63, 1371]],
  containers: [{ at: IGLOO_CHEST, table: 'chests/igloo_chest' }],
  items: [{ at: IGLOO_BREWING_STAND, ...WEAKNESS }],
  mobs: IGLOO_PRISONERS,
});

// A stronghold deep in the deepslate: the End portal room with its twelve frames over the lava
// pool and the silverfish spawner on its stairs, the two-storey library with its chests, the
// corridors and rooms between, and the infested bricks that let silverfish out. Players arrive in
// the portal room facing the portal. (The crop stops at the library's west wall: past it, a
// dungeon had cut into the stronghold, and what its spawner held cannot be read.)
export const STRONGHOLD_PORTAL = Object.freeze({
  inner: Object.freeze({ from: Object.freeze([2462, -49, -1607]), to: Object.freeze([2464, -49, -1605]) }),
  frames: Object.freeze([
    ...[2462, 2463, 2464].map(x => ({ at: [x, -49, -1608], facing: 'south' })),
    ...[2462, 2463, 2464].map(x => ({ at: [x, -49, -1604], facing: 'north' })),
    ...[-1607, -1606, -1605].map(z => ({ at: [2461, -49, z], facing: 'east' })),
    ...[-1607, -1606, -1605].map(z => ({ at: [2465, -49, z], facing: 'west' })),
  ].map(frame => Object.freeze({ at: Object.freeze(frame.at), facing: frame.facing }))),
});
export const STRONGHOLD_SPAWNER = Object.freeze([2463, -49, -1602]);
export const stronghold = capturedBlueprint({
  name: 'stronghold',
  capture: [2433, -37, -1583],
  crop: { from: [2392, -54, -1620], to: [2475, -20, -1545] },
  arrival: [2463, -51, -1595],
  exitPad: [[2462, -52, -1592], [2463, -52, -1592], [2464, -52, -1592]],
  containers: [
    { at: [2395, -31, -1559], table: 'chests/stronghold_library' },
    { at: [2412, -37, -1579], table: 'chests/stronghold_library' },
    { at: [2408, -32, -1570], table: 'chests/stronghold_corridor' },
  ],
  layoutExtra: (centre, seed, at) => ({
    portal: Object.freeze({
      frames: Object.freeze(STRONGHOLD_PORTAL.frames.map(frame => Object.freeze({ at: at(frame.at), facing: frame.facing }))),
      inner: Object.freeze({ min: at(STRONGHOLD_PORTAL.inner.from), max: at(STRONGHOLD_PORTAL.inner.to) }),
    }),
  }),
});

// A stretch of an abandoned mineshaft under the plains: its oak-framed tunnels at four levels,
// rails, cobwebs, the four cave spider spawners in their nests, nine chest minecarts, and the
// deepslate round it with its ore and its lava pools. Players arrive in a tunnel. (The crop leaves
// out a trial chamber to the south-west and a dungeon to the south.)
export const MINESHAFT_CARTS = Object.freeze([
  [-936, -47, -4632], [-947, -52, -4619], [-926, -37, -4635], [-932, -52, -4608], [-920, -43, -4616],
  [-901, -42, -4635], [-891, -42, -4640], [-876, -38, -4633], [-890, -49, -4596],
].map(Object.freeze));
export const MINESHAFT_CART_TABLE = 'chests/abandoned_mineshaft';
export const MINESHAFT_SPAWNERS = Object.freeze([[-927, -47, -4637], [-890, -42, -4630], [-880, -55, -4650], [-895, -55, -4652]].map(Object.freeze));
// Dark tunnel floors far from the arrival, where the monsters of any dark cave turn up.
export const MINESHAFT_MONSTER_SPOTS = Object.freeze([
  [-964, -53, -4603], [-963, -48, -4640], [-945, -47, -4629], [-944, -43, -4652], [-936, -52, -4610],
  [-935, -43, -4583], [-926, -37, -4633], [-914, -48, -4583], [-910, -48, -4561], [-901, -42, -4599],
  [-891, -49, -4569], [-891, -38, -4651], [-888, -38, -4625], [-874, -54, -4643], [-874, -49, -4581],
  [-863, -45, -4622],
].map(Object.freeze));
export const mineshaft = capturedBlueprint({
  name: 'mineshaft',
  capture: [-913, -43, -4606],
  crop: { from: [-965, -58, -4653], to: [-862, -28, -4560] },
  arrival: [-913, -43, -4615],
  yaw: -90,
  exitPad: [[-916, -44, -4616], [-916, -44, -4615], [-916, -44, -4614]],
  carts: MINESHAFT_CARTS.map(at => ({ at, table: MINESHAFT_CART_TABLE })),
  spots: { anchors: MINESHAFT_MONSTER_SPOTS },
});

// The stern of a wrecked ship on a coral reef in a warm ocean (Gumdum, 2026-12-07: "make sure all
// the sea biome stuff is available, coral from warm sea, sea pickles, dolphins, fish, etc"): the
// broken hull on the sea floor 20 blocks down with its captain's cabin, the reef round it of all
// five corals, living and dead, with their fans and sea pickles, seagrass, kelp, and a ravine
// down to magma and its bubble columns. Tropical fish, pufferfish, dolphins, and sea turtles keep coming,
// and drowned in the dark. Players arrive on a small deck on the surface south of it.
//
// The captain's chest holds the add-on's treasure map, not Bedrock's: Bedrock's searches the world
// for buried treasure, and the void has none. The map points to a chest buried under the sand of
// this copy's sea floor; which of the spots below depends on the copy's seed.
export const SHIPWRECK_DECK = Object.freeze({ from: Object.freeze([-12028, 62, -7356]), to: Object.freeze([-12020, 62, -7351]) });
export const SHIPWRECK_MAP_CHEST = Object.freeze([-12024, 41, -7383]);
export const SHIPWRECK_TREASURE_CHEST = Object.freeze([-12019, 40, -7380]);
// Each spot is the stone just under the sea floor's sand: the chest goes there, and the sand over
// it is the one block to dig.
export const BURIED_TREASURE_SPOTS = Object.freeze([
  [-12068, 30, -7337], [-12068, 33, -7425], [-12066, 45, -7382], [-12056, 43, -7359], [-12051, 32, -7405],
  [-12043, 41, -7378], [-12033, 33, -7425], [-12032, 31, -7352], [-12024, 39, -7391], [-12011, 42, -7369],
  [-12008, 36, -7337], [-12006, 38, -7414], [-11986, 35, -7378], [-11980, 35, -7400], [-11980, 37, -7337],
  [-11980, 43, -7425],
].map(Object.freeze));
// Open water over the reef, where its fish, dolphins, and turtles keep coming.
export const REEF_SEA_SPOTS = Object.freeze([
  [-12069, 52, -7426], [-12069, 52, -7336], [-12066, 52, -7384], [-12048, 52, -7360], [-12024, 52, -7426],
  [-12024, 52, -7381], [-12024, 52, -7336], [-11979, 52, -7426], [-11979, 52, -7381], [-11979, 52, -7336],
].map(Object.freeze));
// Water just over the sea floor, where drowned come in the dark.
export const REEF_FLOOR_SPOTS = Object.freeze([
  [-12069, 33, -7336], [-12069, 34, -7426], [-12060, 39, -7387], [-12045, 38, -7351], [-12027, 36, -7417],
  [-12024, 40, -7372], [-12018, 38, -7336], [-12003, 38, -7396], [-11997, 37, -7357], [-11982, 40, -7420],
  [-11979, 32, -7378], [-11979, 39, -7336],
].map(Object.freeze));
// Kelp (Gumdum, 2026-12-09: "add kelp to the shipwreck expedition"). A warm ocean grows none, so
// the reading has none: nine patches of it are planted on the copy's sandy and gravel sea floor,
// in open water well away from the wreck, the coral, the buried treasure, and the spots its sea
// life and drowned come to. Each spot is the water just over the floor, where a stalk's first
// block goes; each stalk is 6 to 18 blocks tall, by the copy's seed, and grows on from there.
// Kelp is not locked ground: it is there to take home.
export const KELP_SPOTS = Object.freeze([
  [-12070, 36, -7351], [-12070, 36, -7350], [-12069, 37, -7351], [-12069, 36, -7350], [-12068, 37, -7351],
  [-12068, 36, -7350], [-12067, 34, -7408], [-12067, 34, -7407], [-12067, 34, -7406], [-12049, 35, -7427],
  [-12049, 35, -7426], [-12049, 36, -7425], [-12048, 35, -7427], [-12048, 36, -7426], [-12048, 36, -7425],
  [-12047, 35, -7427], [-12047, 35, -7426], [-12047, 36, -7425], [-12041, 36, -7340], [-12040, 37, -7340],
  [-12039, 38, -7340], [-12033, 35, -7410], [-12032, 34, -7410], [-12021, 39, -7365], [-12021, 38, -7364],
  [-12020, 39, -7365], [-12020, 39, -7364], [-12011, 37, -7401], [-12010, 37, -7401], [-12010, 37, -7400],
  [-12009, 37, -7401], [-12009, 37, -7400], [-11996, 39, -7382], [-11995, 39, -7382], [-11995, 39, -7381],
  [-11994, 39, -7383], [-11994, 39, -7382], [-11994, 39, -7381], [-11992, 37, -7344], [-11992, 37, -7343],
  [-11991, 37, -7344], [-11991, 37, -7343], [-11990, 37, -7344], [-11990, 37, -7343], [-11990, 37, -7342],
].map(Object.freeze));
export const KELP_HEIGHT = Object.freeze([6, 18]);
function kelpSteps(seed, at) {
  const random = createRandom(deriveSeed(seed, 'shipwreck-kelp'));
  const steps = [];
  for (const [x, y, z] of KELP_SPOTS) {
    const height = random.int(KELP_HEIGHT[0], KELP_HEIGHT[1]);
    for (let dy = 0; dy < height; dy += 1) {
      // Kept in its water, as the reef's coral is, or it would break off.
      steps.push({ ...block(at([x, y + dy, z]), 'minecraft:kelp'), waterlogged: true });
    }
  }
  return steps;
}
export function buriedTreasureSpot(seed) {
  return createRandom(deriveSeed(seed, 'shipwreck-treasure')).pick(BURIED_TREASURE_SPOTS);
}
export const shipwreck = capturedBlueprint({
  name: 'shipwreck',
  capture: [-12024, 64, -7381],
  crop: { from: [-12072, 10, -7429], to: [-11976, 66, -7333] },
  arrival: [-12024, 63, -7354],
  exitPad: [[-12025, 62, -7352], [-12024, 62, -7352], [-12023, 62, -7352]],
  containers: [{ at: SHIPWRECK_TREASURE_CHEST, table: 'chests/shipwrecktreasure' }],
  items: [{ at: SHIPWRECK_MAP_CHEST, item: TREASURE_MAP_ITEM, amount: 1, lore: TREASURE_MAP_LORE }],
  spots: { anchors: REEF_FLOOR_SPOTS, seaAnchors: REEF_SEA_SPOTS },
  layoutExtra: (centre, seed, at) => {
    const treasure = at(buriedTreasureSpot(seed));
    return { treasure, digSpots: Object.freeze([Object.freeze({ ...treasure, y: treasure.y + 1 })]) };
  },
  stepsExtra: (centre, seed, at) => {
    const random = createRandom(deriveSeed(seed, 'shipwreck'));
    const treasure = at(buriedTreasureSpot(seed));
    const map = at(SHIPWRECK_MAP_CHEST);
    return [
      fill(at(SHIPWRECK_DECK.from), at(SHIPWRECK_DECK.to), 'minecraft:polished_blackstone_bricks'),
      // The rest of the captain's things, as the old map chest had.
      item(map, 'minecraft:paper', random.int(1, 4)),
      item(map, 'minecraft:feather', random.int(1, 3)),
      block(treasure, 'minecraft:chest'),
      loot(treasure, 'chests/buriedtreasure'),
      ...kelpSteps(seed, at),
    ];
  },
});

// A woodland mansion in the dark forest: three floors of rooms on its cobblestone foundation, the
// red-carpet halls, the storage room of empty double chests, the allium room, and the room of dark
// oak saplings, with ten vindicators and two evokers where the game put them. Players arrive on
// the cobblestone porch facing the front door; the exit arch stands at the porch's edge. Which of
// its 35 chests hold loot was read on the throwaway by pulling from each with a hopper: five give
// the mansion's own loot, one holds 8 alliums and one 28 dark oak saplings (both put back as read;
// the slots they were in were not read), and the rest are empty, as in the game.
export const MANSION_LOOT_CHESTS = Object.freeze([
  [-8201, 97, 589], [-8200, 83, 619], [-8171, 105, 585], [-8171, 105, 597], [-8168, 92, 631],
].map(Object.freeze));
export const MANSION_ALLIUM_CHEST = Object.freeze([-8190, 86, 640]);
export const MANSION_SAPLING_CHEST = Object.freeze([-8190, 78, 609]);
export const MANSION_ILLAGERS = Object.freeze([
  ['minecraft:vindicator', -8204.8, 86, 595.6], ['minecraft:vindicator', -8188.6, 78.1, 609.9],
  ['minecraft:evocation_illager', -8186.2, 97.1, 603.9], ['minecraft:vindicator', -8175.3, 86, 607.6],
  ['minecraft:evocation_illager', -8167.8, 86, 600.5], ['minecraft:vindicator', -8168.7, 78.1, 611.5],
  ['minecraft:vindicator', -8195.5, 97.1, 621.3], ['minecraft:vindicator', -8175.7, 86, 616.6],
  ['minecraft:vindicator', -8186.7, 78.1, 629.5], ['minecraft:vindicator', -8179.3, 97, 618.5],
  ['minecraft:vindicator', -8192.8, 86.1, 639.6], ['minecraft:vindicator', -8196.7, 86.1, 642.5],
].map(([type, x, y, z]) => Object.freeze({ at: Object.freeze([x, y, z]), type })));
export const mansion = capturedBlueprint({
  name: 'mansion',
  capture: [-8179, 77, 620],
  crop: { from: [-8222, 50, 568], to: [-8136, 112, 673] },
  arrival: [-8175, 78, 657],
  exitPad: [[-8176, 77, 659], [-8175, 77, 659], [-8174, 77, 659]],
  containers: MANSION_LOOT_CHESTS.map(at => ({ at, table: 'chests/woodland_mansion' })),
  items: [
    ...Array.from({ length: 8 }, (_, slot) => ({ at: MANSION_ALLIUM_CHEST, item: 'minecraft:allium', amount: 1, slot })),
    ...[9, 10, 9].map((amount, slot) => ({ at: MANSION_SAPLING_CHEST, item: 'minecraft:dark_oak_sapling', amount, slot })),
  ],
  mobs: MANSION_ILLAGERS,
});

// An ancient city in the deep dark (the last gate, Gumdum, 2026-12-09: "find an ancient city"): its
// middle, 142 blocks square round the great portal frame of reinforced deepslate, with the halls,
// towers, and houses of deepslate bricks and tiles round it, gray wool and soul lanterns, sculk
// and its catalysts, sensors, and 44 shriekers, every one able to summon the warden, as the game
// made them. The city is bigger than a copy's square, so the crop is the part round the portal;
// its rock runs on to the walls. Players arrive on the floor west of the middle, facing the portal.
//
// Its 17 chests hold the city's own loot: on the throwaway each was pulled from with a hopper,
// and every one gave chests/ancient_city (no ice box among them). It is deep in the rock, so its
// walls and a roof over it are bedrock: no daylight comes in where the crop cuts a cave open.
export const ANCIENT_CITY_CHESTS = Object.freeze([
  [22, -37, 514], [26, -44, 384], [27, -48, 501], [56, -44, 391], [60, -50, 385], [62, -50, 510],
  [87, -49, 511], [91, -48, 383], [109, -49, 435], [114, -50, 410], [140, -50, 410], [141, -50, 477],
  [141, -50, 516], [143, -50, 430], [145, -50, 469], [145, -50, 508], [147, -44, 424],
].map(Object.freeze));
export const ANCIENT_CITY_PORTAL = Object.freeze({ from: Object.freeze([80, -35, 438]), to: Object.freeze([80, -28, 459]) });
export const ancientCity = capturedBlueprint({
  name: 'ancient_city',
  capture: [80, -51, 448],
  crop: { from: [9, -55, 377], to: [150, -14, 518] },
  arrival: [61, -50, 447],
  yaw: -90,
  exitPad: [[58, -51, 446], [58, -51, 447], [58, -51, 448]],
  containers: ANCIENT_CITY_CHESTS.map(at => ({ at, table: 'chests/ancient_city' })),
  walls: 'minecraft:bedrock',
  roof: 'minecraft:bedrock',
});
