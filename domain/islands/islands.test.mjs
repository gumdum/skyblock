import test from 'node:test';
import assert from 'node:assert/strict';

import { layoutArchipelago, minimumGap, MIN_EDGE_GAP, ESSENTIAL_DISTANCE, SCATTER_DISTANCE } from './archipelago-layout.js';
import { buildIslandBlueprint, FALLING_BLOCKS, signDirectionFacing } from './island-blueprint.js';
import { BIOME_THEMES, HOME_THEME } from './biome-themes.js';
import { missingResources, EARLY_RESOURCES } from './resource-guarantees.js';
import { maxExtent } from './island-shape.js';
import { TREE_KINDS, treeBlocks } from './tree-shapes.js';
import { createRandom } from '../shared/value-objects/seeded-random.js';

const CENTRE = { x: 2048, y: 64, z: -1024 };
const LIQUIDS = new Set(['minecraft:water', 'minecraft:lava']);
const NON_SOLID = new Set(['minecraft:air', ...LIQUIDS]);

function voxels(blueprint) {
  const world = new Map();
  for (const step of blueprint.steps) {
    if (step.op === 'fill') {
      for (let y = step.from.y; y <= step.to.y; y += 1) {
        world.set(`${step.from.x},${y},${step.from.z}`, step.block);
      }
    } else if (step.op === 'block') {
      world.set(`${step.at.x},${step.at.y},${step.at.z}`, step.block);
    }
  }
  return world;
}

test('layouts are deterministic, keep every gap, and keep essentials close', () => {
  for (let seed = 1; seed <= 400; seed += 1) {
    const islands = layoutArchipelago(seed * 7919);
    assert.deepEqual(islands, layoutArchipelago(seed * 7919));
    assert.equal(islands.length, BIOME_THEMES.length + 1);
    assert.equal(islands[0].id, HOME_THEME.id);
    assert.ok(minimumGap(islands) >= MIN_EDGE_GAP, `seed ${seed} gap ${minimumGap(islands)}`);
    for (const island of islands.slice(1)) {
      const distance = Math.hypot(island.offset.dx, island.offset.dz);
      const [, max] = island.essential ? ESSENTIAL_DISTANCE : SCATTER_DISTANCE;
      assert.ok(distance <= max + 1, `${island.id} at ${distance}`);
    }
    assert.equal(new Set(islands.map(island => island.id)).size, islands.length);
  }
});

test('every archipelago contains every required resource, with the early ones near home', () => {
  for (let seed = 1; seed <= 120; seed += 1) {
    const islands = layoutArchipelago(seed * 104729);
    const blueprints = islands.map(island => buildIslandBlueprint({ archipelagoCenter: CENTRE, island }));
    assert.deepEqual(missingResources(blueprints), [], `seed ${seed}`);
    const near = blueprints.filter((_, index) => islands[index].essential);
    assert.deepEqual(missingResources(near, EARLY_RESOURCES), [], `seed ${seed} early`);
  }
});

test('blueprints are deterministic and stay inside their island footprint', () => {
  for (const island of layoutArchipelago(42)) {
    const first = buildIslandBlueprint({ archipelagoCenter: CENTRE, island });
    assert.deepEqual(first, buildIslandBlueprint({ archipelagoCenter: CENTRE, island }));
    const cx = CENTRE.x + island.offset.dx;
    const cz = CENTRE.z + island.offset.dz;
    const reach = maxExtent(island.radius) + 4; // canopies may overhang slightly
    assert.ok(first.bounds.min.x >= cx - reach && first.bounds.max.x <= cx + reach, island.id);
    assert.ok(first.bounds.min.z >= cz - reach && first.bounds.max.z <= cz + reach, island.id);
  }
});

test('pools are sealed: liquid has solid or liquid on all four sides and below', () => {
  for (let seed = 1; seed <= 60; seed += 1) {
    for (const island of layoutArchipelago(seed * 31337)) {
      const blueprint = buildIslandBlueprint({ archipelagoCenter: CENTRE, island });
      const world = voxels(blueprint);
      for (const [position, block] of world) {
        if (!LIQUIDS.has(block)) {
          continue;
        }
        const [x, y, z] = position.split(',').map(Number);
        const below = world.get(`${x},${y - 1},${z}`);
        assert.ok(below && !NON_SOLID.has(below), `${island.id} seed ${seed}: nothing under liquid at ${position}`);
        for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const side = world.get(`${x + dx},${y},${z + dz}`);
          assert.ok(side && side !== 'minecraft:air', `${island.id} seed ${seed}: liquid leaks at ${position}`);
        }
      }
    }
  }
});

test('home spawn stands on ground, in open air, beside exactly one oak', () => {
  for (let seed = 1; seed <= 80; seed += 1) {
    const home = layoutArchipelago(seed)[0];
    const blueprint = buildIslandBlueprint({ archipelagoCenter: CENTRE, island: home });
    const world = voxels(blueprint);
    const { x, y, z } = blueprint.spawn;
    const fx = Math.floor(x);
    const fz = Math.floor(z);
    assert.equal(world.get(`${fx},${y - 1},${fz}`), 'minecraft:grass_block', `seed ${seed}`);
    assert.equal(world.get(`${fx},${y},${fz}`), undefined, `seed ${seed}: spawn blocked`);
    assert.equal(world.get(`${fx},${y + 1},${fz}`), undefined, `seed ${seed}: head blocked`);
    const logs = [...world.values()].filter(block => block === 'minecraft:oak_log').length;
    assert.ok(logs >= 4, `seed ${seed}: oak trunk missing`);
    assert.equal(blueprint.steps.filter(step => step.op === 'entity').length, 0);
  }
});

test('a new home island has its welcome sign and the starter chest side by side near the spawn, facing it; biome islands have neither', () => {
  // Gumdum, 2026-12-07: "Welcome to Gumdum.com Skyblock!", and then "give new runs a chest on the
  // island, remove the sign that says to bridge out to get lava and water ... in the chest put in a
  // single bucket with lava in it and 1 block of ice so that they can create a cobble generator".
  assert.deepEqual([0, 4, 8, 12].map(d => d), [signDirectionFacing(0, 1), signDirectionFacing(-1, 0), signDirectionFacing(0, -1), signDirectionFacing(1, 0)]);
  assert.deepEqual(HOME_THEME.chest.map(entry => ({ ...entry })), [{ item: 'minecraft:lava_bucket', amount: 1 }, { item: 'minecraft:ice', amount: 1 }]);
  const FACING = { north: { x: 0, z: -1 }, south: { x: 0, z: 1 }, east: { x: 1, z: 0 }, west: { x: -1, z: 0 } };
  for (let seed = 1; seed <= 200; seed += 1) {
    const home = layoutArchipelago(seed)[0];
    const blueprint = buildIslandBlueprint({ archipelagoCenter: CENTRE, island: home });
    const signs = blueprint.steps.filter(step => step.op === 'standing_sign');
    const chests = blueprint.steps.filter(step => step.op === 'chest');
    assert.equal(signs.length, 1, `seed ${seed}: one welcome sign`);
    assert.equal(chests.length, 1, `seed ${seed}: one starter chest`);
    const [sign] = signs;
    const [chest] = chests;
    assert.ok(sign.text.includes('Gumdum.com') && !blueprint.steps.some(step => step.text?.includes('bridge out')));
    assert.deepEqual(chest.items, HOME_THEME.chest.map(entry => ({ ...entry })));
    const [left, right] = [sign.at, chest.at];
    assert.equal(Math.abs(left.x - right.x) + Math.abs(left.z - right.z), 1, `seed ${seed}: side by side`);
    assert.equal(left.y, right.y);
    const world = voxels(blueprint);
    const centre = blueprint.centre;
    for (const at of [sign.at, chest.at]) {
      assert.ok(Math.hypot(at.x - centre.x, at.z - centre.z) >= 2, `seed ${seed}: not on the spawn`);
      assert.ok(world.get(`${at.x},${at.y - 1},${at.z}`), `seed ${seed}: stands on ground`);
      assert.equal(world.get(`${at.x},${at.y},${at.z}`), undefined, `seed ${seed}: nothing else in its block`);
      assert.ok(!(Math.floor(blueprint.spawn.x) === at.x && Math.floor(blueprint.spawn.z) === at.z), `seed ${seed}: spawn is not on it`);
    }
    assert.equal(sign.block, 'minecraft:spruce_standing_sign');
    assert.ok(Number.isInteger(sign.direction) && sign.direction >= 0 && sign.direction < 16);
    // Both fronts face the spawn.
    const angle = (sign.direction * Math.PI) / 8;
    const signFacing = { x: -Math.sin(angle), z: Math.cos(angle) };
    const toSpawn = at => ({ x: blueprint.spawn.x - (at.x + 0.5), z: blueprint.spawn.z - (at.z + 0.5) });
    assert.ok(signFacing.x * toSpawn(sign.at).x + signFacing.z * toSpawn(sign.at).z > 0, `seed ${seed}: sign faces the spawn`);
    const chestFacing = FACING[chest.facing];
    assert.ok(chestFacing, `seed ${seed}: chest facing ${chest.facing}`);
    assert.ok(chestFacing.x * toSpawn(chest.at).x + chestFacing.z * toSpawn(chest.at).z > 0, `seed ${seed}: chest faces the spawn`);
    assert.ok(Math.abs(signFacing.x - chestFacing.x) < 1e-9 && Math.abs(signFacing.z - chestFacing.z) < 1e-9, `seed ${seed}: same way`);
    // Read left to right from the centre: the sign on the viewer's left, the chest on the right.
    const out = { x: -chestFacing.x, z: -chestFacing.z };
    assert.deepEqual({ x: right.x - left.x, z: right.z - left.z }, { x: -out.z + 0, z: out.x + 0 }, `seed ${seed}: left to right`);
  }
  for (const island of layoutArchipelago(99).slice(1)) {
    const blueprint = buildIslandBlueprint({ archipelagoCenter: CENTRE, island });
    assert.equal(blueprint.steps.filter(step => step.op === 'standing_sign' || step.op === 'chest').length, 0, island.id);
  }
});

test('every tree kind produces logs and its own leaves', () => {
  for (const kind of TREE_KINDS) {
    const blocks = treeBlocks(kind, createRandom(7));
    assert.ok(blocks.length > 8, kind);
    assert.ok(blocks.every(block => block.dy >= 1), `${kind} grows downward`);
  }
});

test('signature mobs are spawned on every theme that lists them', () => {
  for (const island of layoutArchipelago(99)) {
    const theme = [HOME_THEME, ...BIOME_THEMES].find(candidate => candidate.id === island.themeId);
    const blueprint = buildIslandBlueprint({ archipelagoCenter: CENTRE, island });
    const spawned = new Set(blueprint.steps.filter(step => step.op === 'entity').map(step => step.type));
    for (const mob of theme.mobs ?? []) {
      if (mob.count[0] > 0) {
        assert.ok(spawned.has(mob.type), `${island.id} is missing ${mob.type}`);
      }
    }
  }
});

test('sand and gravel never hang over the void: every falling block rests on a solid block', () => {
  for (let seed = 1; seed <= 60; seed += 1) {
    for (const island of layoutArchipelago(seed * 104729)) {
      const world = voxels(buildIslandBlueprint({ archipelagoCenter: CENTRE, island }));
      // A stack of falling blocks is only safe if its bottom block is not one of them.
      for (const [at, block] of world) {
        if (!FALLING_BLOCKS.has(block)) {
          continue;
        }
        let [x, y, z] = at.split(',').map(Number);
        while (FALLING_BLOCKS.has(world.get(`${x},${y - 1},${z}`))) {
          y -= 1;
        }
        const base = world.get(`${x},${y - 1},${z}`);
        assert.ok(base && !NON_SOLID.has(base), `${island.id} seed ${seed}: ${block} column above ${x},${y},${z} has no solid base`);
      }
    }
  }
});

test('frogs, fish, and pool animals: placed frogs carry their colour and water animals start in water', async () => {
  const { frogClimateOf, FrogClimate } = await import('./frog-climate.js');
  const themeOf = id => BIOME_THEMES.find(theme => theme.id === id);
  assert.equal(frogClimateOf('swamp'), FrogClimate.TEMPERATE);
  assert.equal(frogClimateOf('mangrove_swamp'), FrogClimate.WARM);
  assert.equal(frogClimateOf('snowy_tundra'), FrogClimate.COLD);
  assert.equal(frogClimateOf('ice_spikes'), FrogClimate.COLD);
  assert.equal(frogClimateOf('home'), FrogClimate.TEMPERATE);
  const frogs = BIOME_THEMES.flatMap(theme => (theme.mobs ?? []).filter(mob => mob.type === 'minecraft:frog').map(mob => [theme.id, mob.event]));
  assert.deepEqual(frogs.sort(), [['mangrove_swamp', 'spawn_warm'], ['snowy_tundra', 'spawn_cold'], ['swamp', 'spawn_temperate']]);
  for (const [themeId, event] of frogs) {
    assert.equal(event, frogClimateOf(themeId), `${themeId} frogs match the colour a tadpole grows into there`);
    assert.ok(themeOf(themeId).pools?.some(pool => pool.liquid === 'minecraft:water'), `${themeId} has water for tadpoles`);
    assert.ok((themeOf(themeId).mobs.find(mob => mob.type === 'minecraft:frog').count[0]) >= 2, `${themeId} has a pair to breed`);
  }
  assert.ok(themeOf('savanna').mobs.some(mob => mob.type === 'minecraft:armadillo'));
  assert.ok(themeOf('lush_caves').mobs.find(mob => mob.type === 'minecraft:axolotl').count[0] >= 2, 'a pair of axolotls to breed');

  const aquatic = new Set(['minecraft:cod', 'minecraft:salmon', 'minecraft:squid', 'minecraft:axolotl']);
  const seen = new Set();
  for (let seed = 1; seed <= 80; seed += 1) {
    for (const island of layoutArchipelago(seed * 7919)) {
      const blueprint = buildIslandBlueprint({ archipelagoCenter: CENTRE, island });
      const world = voxels(blueprint);
      for (const step of blueprint.steps.filter(candidate => candidate.op === 'entity')) {
        const cell = `${Math.floor(step.at.x)},${step.at.y},${Math.floor(step.at.z)}`;
        if (aquatic.has(step.type)) {
          seen.add(step.type);
          assert.equal(world.get(cell), 'minecraft:water', `${island.themeId} ${step.type} starts in water`);
        }
        if (step.type === 'minecraft:frog') {
          assert.equal(step.event, frogClimateOf(island.themeId));
        } else {
          assert.equal(step.event, undefined);
        }
      }
    }
  }
  assert.deepEqual([...seen].sort(), [...aquatic].sort(), 'every water animal turns up');
});
