import test from 'node:test';
import assert from 'node:assert/strict';

import {
  WILDLIFE, WILDLIFE_BY_THEME, Medium, herdFor, isDaylight, islandOwningSpot, presentOn, wildlifeOf, wildlifeTypes,
} from './island-wildlife.js';
import { BIOME_THEMES } from './biome-themes.js';

const M = name => `minecraft:${name}`;
// A random that always rolls `roll` (0..1) and picks the low end of ranges.
const fixed = (roll = 0) => ({ next: () => roll, int: min => min, range: min => min });
const day = { daytime: true, light: 15 };
const none = { [Medium.LAND]: 0, [Medium.WATER]: 0, [Medium.MONSTER]: 0 };

test('every island has its vanilla biome animals, and the home island is Plains', () => {
  for (const theme of BIOME_THEMES) {
    assert.ok(Array.isArray(WILDLIFE_BY_THEME[theme.id]), `${theme.id} has a wildlife list`);
  }
  assert.deepEqual(wildlifeOf('home'), WILDLIFE_BY_THEME.plains);
  const types = themeId => wildlifeOf(themeId).map(entry => entry.type);
  assert.ok(['panda', 'parrot', 'ocelot'].every(name => types('jungle').includes(M(name)) && types('bamboo_jungle').includes(M(name))));
  assert.equal(wildlifeOf('bamboo_jungle').find(entry => entry.type === M('panda')).weight, 40, 'pandas four times as likely in bamboo');
  assert.equal(wildlifeOf('jungle').find(entry => entry.type === M('panda')).weight, 10);
  assert.ok(types('snowy_tundra').includes(M('polar_bear')) && types('ice_spikes').includes(M('polar_bear')));
  assert.ok(types('oak_forest').includes(M('wolf')) && types('taiga').includes(M('fox')));
  assert.deepEqual(types('stony_peaks'), [], 'vanilla stony peaks spawns no animals');
  assert.ok(wildlifeTypes().includes(M('tropicalfish')));
});

test('a herd only where the animal can stand, in daylight, within the island cap', () => {
  const jungle = ground => herdFor({ themeId: 'jungle', groundTypeId: ground, ...day, present: none, random: fixed(0.99) });
  assert.equal(jungle(M('grass_block')).type, M('parrot'), 'the heaviest weight last');
  assert.equal(jungle(M('sand')), null, 'nothing in the jungle stands on sand');
  assert.equal(herdFor({ themeId: 'jungle', groundTypeId: M('grass_block'), daytime: false, light: 15, present: none, random: fixed() }), null, 'not at night');
  assert.equal(herdFor({ themeId: 'jungle', groundTypeId: M('grass_block'), daytime: true, light: 5, present: none, random: fixed() }), null, 'not in the dark');
  assert.equal(herdFor({ themeId: 'swamp', groundTypeId: M('mud'), daytime: false, present: none, random: fixed() }).type, M('frog'), 'frogs need no light');
  assert.equal(herdFor({ themeId: 'mushroom_fields', groundTypeId: M('mycelium'), daytime: true, light: 8, present: none, random: fixed() }), null, 'mooshrooms need light 9');
  assert.equal(herdFor({ themeId: 'beach', groundTypeId: M('sand'), ...day, present: none, random: fixed() }).type, M('turtle'));
  assert.equal(herdFor({ themeId: 'beach', groundTypeId: M('water'), ...day, present: none, random: fixed() }), null, 'turtles do not spawn in water');
  const fish = herdFor({ themeId: 'mangrove_swamp', groundTypeId: M('water'), ...day, present: none, random: fixed() });
  assert.deepEqual([fish.type, fish.medium, fish.count], [M('tropicalfish'), Medium.WATER, 3]);

  const llamas = present => herdFor({ themeId: 'savanna', groundTypeId: M('grass_block'), ...day, present, random: fixed(0.99) });
  assert.equal(llamas(none).count, 4, 'a llama herd is 4');
  assert.equal(llamas({ ...none, [Medium.LAND]: WILDLIFE.cap.land - 1 }).count, 1, 'no bigger than the room left');
  assert.equal(llamas({ ...none, [Medium.LAND]: WILDLIFE.cap.land }), null, 'a full island gets nothing');
  assert.equal(herdFor({ themeId: 'mangrove_swamp', groundTypeId: M('grass_block'), ...day, present: { ...none, [Medium.WATER]: 6 }, random: fixed() }).type, M('frog'),
    'full of fish still has room for frogs');
});

test('the biome colour: warm and cold farm animals, wolf coats, and warm frogs', () => {
  const cowOn = themeId => herdFor({ themeId, groundTypeId: M('grass_block'), ...day, present: none, random: fixed(0.4) });
  assert.equal(cowOn('savanna').type, M('cow'));
  assert.deepEqual({ ...cowOn('savanna').properties }, { 'minecraft:climate_variant': 'warm' });
  assert.deepEqual({ ...cowOn('taiga').properties }, { 'minecraft:climate_variant': 'cold' });
  assert.equal(cowOn('plains').properties, undefined, 'temperate is the default');
  const wolfOn = themeId => herdFor({ themeId, groundTypeId: M('grass_block'), ...day, present: none, random: fixed(0.999) });
  assert.deepEqual([wolfOn('oak_forest').type, wolfOn('oak_forest').event], [M('wolf'), 'minecraft:spawn_wild_woods']);
  assert.equal(wolfOn('taiga').event, 'minecraft:spawn_wild_pale');
  assert.equal(herdFor({ themeId: 'mangrove_swamp', groundTypeId: M('mud'), ...day, present: none, random: fixed() }).event, 'spawn_warm');
});

test('a spot belongs to its nearest island; counts are only of that island\'s kinds; daylight hours', () => {
  const islands = [{ id: 'home', themeId: 'home', offset: { dx: 0, dz: 0 } }, { id: 'a', themeId: 'jungle', offset: { dx: 40, dz: 0 } }];
  const centre = { x: 1000, y: 64, z: 1000 };
  assert.equal(islandOwningSpot({ x: 1019, y: 200, z: 1000 }, centre, islands).id, 'home');
  assert.equal(islandOwningSpot({ x: 1021, y: 0, z: 1000 }, centre, islands).id, 'a', 'any height');
  assert.deepEqual(presentOn('jungle', [M('parrot'), M('panda'), M('turtle')]), { land: 2, water: 0, monster: 0 });
  assert.ok(isDaylight(0) && isDaylight(12999) && isDaylight(23000) && isDaylight(24000 + 6000));
  assert.ok(!isDaylight(13000) && !isDaylight(18000) && !isDaylight(22999));
});

test('slimes come to swamps in the dark, between y 51 and 69, and are not kept', () => {
  const slimeIn = (themeId, extra) => herdFor({ themeId, groundTypeId: M('grass_block'), present: none, random: fixed(0.99), y: 65, ...extra });
  for (const themeId of ['swamp', 'mangrove_swamp']) {
    const night = slimeIn(themeId, { daytime: false, light: 15 });
    assert.equal(night.type, M('slime'), `${themeId} at night`);
    assert.equal(night.persistent, false, 'monsters despawn like vanilla');
    assert.equal(night.medium, Medium.MONSTER);
    assert.equal(slimeIn(themeId, { daytime: true, light: 4 }).type, M('slime'), `${themeId} in a dark spot by day`);
  }
  assert.notEqual(slimeIn('swamp', { daytime: true, light: 15 })?.type, M('slime'), 'not in daylight');
  assert.notEqual(slimeIn('swamp', { daytime: false, light: 15, y: 75 })?.type, M('slime'), 'not above y 69');
  assert.notEqual(slimeIn('swamp', { daytime: false, light: 15, y: 50 })?.type, M('slime'), 'not below y 51');
  assert.equal(slimeIn('swamp', { daytime: false, light: 15, present: { ...none, [Medium.MONSTER]: 4 } })?.type ?? null, M('frog'), 'slime cap reached: frogs still come');
  assert.equal(slimeIn('swamp', { daytime: false, light: 15, present: { ...none, [Medium.LAND]: 6 } }).type, M('slime'), 'slimes have their own cap');
  assert.ok(!wildlifeOf('plains').some(entry => entry.type === M('slime')), 'only swamps');
  assert.equal(wildlifeOf('swamp').find(entry => entry.type === M('cow')).persistent, true, 'animals are kept');
});

test('Ice Caves brings frostbites (and some strays) in the dark, in packs of 2 to 4, on any ground, and does not keep them', () => {
  const frostbiteIn = extra => herdFor({ themeId: 'ice_caves', groundTypeId: M('packed_ice'), present: none, random: fixed(0), ...extra });
  const night = frostbiteIn({ daytime: false, light: 15 });
  assert.equal(night.type, M('frostbite'));
  assert.equal(night.medium, Medium.MONSTER);
  assert.equal(night.persistent, false, 'monsters despawn like vanilla');
  assert.equal(night.count, 2);
  assert.equal(frostbiteIn({ daytime: true, light: 5, groundTypeId: M('calcite') }).type, M('frostbite'), 'a dark spot by day, on calcite');
  assert.equal(frostbiteIn({ daytime: true, light: 15 }), null, 'not in daylight');
  assert.equal(frostbiteIn({ daytime: false, light: 15, present: { ...none, [Medium.MONSTER]: 4 } }), null, 'monster cap');
  assert.equal(herdFor({ themeId: 'ice_caves', groundTypeId: M('water'), daytime: false, light: 0, present: none, random: fixed(0) }), null, 'not in water');
  assert.deepEqual(wildlifeOf('ice_caves').map(entry => [entry.type, entry.weight, [...entry.herd], entry.maxLight, entry.persistent]),
    [[M('frostbite'), 50, [2, 4], 7, false], [M('stray'), 10, [1, 2], 7, false]]);
  assert.ok(!wildlifeOf('snowy_tundra').some(entry => entry.type === M('frostbite')), 'only Ice Caves');
});

test('Sulfur Caves brings back sulfur cubes in herds of 2 to 4, in any light, and keeps them', () => {
  const entry = wildlifeOf('sulfur_caves')[0];
  assert.equal(entry.type, M('sulfur_cube'));
  assert.equal(entry.weight, 150);
  assert.deepEqual(entry.herd, [2, 4]);
  for (const light of [{ daytime: true, light: 15 }, { daytime: false, light: 0 }]) {
    const herd = herdFor({ themeId: 'sulfur_caves', groundTypeId: M('sulfur'), ...light, present: none, random: fixed() });
    assert.equal(herd.type, M('sulfur_cube'));
    assert.equal(herd.medium, Medium.LAND);
    assert.equal(herd.persistent, true);
    assert.equal(herd.count, 2);
  }
  assert.equal(herdFor({ themeId: 'sulfur_caves', groundTypeId: M('water'), ...day, present: none, random: fixed() }), null);
  assert.ok(wildlifeTypes().includes(M('sulfur_cube')));
});

test('Dappled Forest brings cold farm animals, foxes, and rabbits; Pale Garden brings no animal', () => {
  const types = wildlifeOf('dappled_forest').map(entry => entry.type);
  for (const name of ['sheep', 'chicken', 'pig', 'cow', 'fox', 'rabbit']) {
    assert.ok(types.includes(M(name)), name);
  }
  const herds = [0, 0.2, 0.4, 0.6].map(roll => herdFor({ themeId: 'dappled_forest', groundTypeId: M('grass_block'), ...day, present: none, random: fixed(roll) }));
  const farm = herds.filter(herd => ['chicken', 'pig', 'cow'].map(M).includes(herd.type));
  assert.ok(farm.length >= 2);
  for (const herd of farm) {
    assert.deepEqual({ ...herd.properties }, { 'minecraft:climate_variant': 'cold' }, `${herd.type} in its cold colours`);
  }
  assert.equal(herdFor({ themeId: 'dappled_forest', groundTypeId: M('grass_block'), ...day, present: none, random: fixed(0.999) }).type, M('rabbit'));
  assert.deepEqual(wildlifeOf('pale_garden'), [], 'the Creaking comes from its heart, nothing else lives there');
  assert.equal(herdFor({ themeId: 'pale_garden', groundTypeId: M('pale_moss_block'), daytime: false, present: none, random: fixed() }), null);
});
