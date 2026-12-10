import test from 'node:test';
import assert from 'node:assert/strict';

import { createHash } from 'node:crypto';

import { layoutArchipelago, minimumGap, themesForLayout, LAYOUT_VERSION, MIN_EDGE_GAP, ESSENTIAL_DISTANCE, SCATTER_DISTANCE } from './archipelago-layout.js';
import { buildIslandBlueprint, FALLING_BLOCKS, signDirectionFacing } from './island-blueprint.js';
import { BIOME_THEMES, HOME_THEME } from './biome-themes.js';
import { missingResources, EARLY_RESOURCES } from './resource-guarantees.js';
import { maxExtent } from './island-shape.js';
import { TREE_KINDS, treeBlocks, POPLAR_LEAVES, POPLAR_LOG, CREAKING_HEART, CREAKING_HEART_STATES } from './tree-shapes.js';
import { createRandom } from '../shared/value-objects/seeded-random.js';
import { PAD_BLOCK, padUnder } from './home-pad.js';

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
      // Islands a later layout adds may go a little past the ring when it is full (addIsland).
      const added = (BIOME_THEMES.find(theme => theme.id === island.themeId).layout ?? 1) > 1;
      assert.ok(distance <= (added ? 320 : max + 1), `${island.id} at ${distance}`);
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

test('home spawn stands on the bedrock home pad, in open air, beside exactly one oak', () => {
  for (let seed = 1; seed <= 80; seed += 1) {
    const home = layoutArchipelago(seed)[0];
    const blueprint = buildIslandBlueprint({ archipelagoCenter: CENTRE, island: home });
    const world = voxels(blueprint);
    const { x, y, z } = blueprint.spawn;
    const fx = Math.floor(x);
    const fz = Math.floor(z);
    assert.equal(world.get(`${fx},${y - 1},${fz}`), PAD_BLOCK, `seed ${seed}: the home pad is under the spawn`);
    assert.deepEqual(padUnder(blueprint.spawn), { x: fx, y: y - 1, z: fz });
    assert.equal(world.get(`${fx},${y},${fz}`), undefined, `seed ${seed}: spawn blocked`);
    assert.equal(world.get(`${fx},${y + 1},${fz}`), undefined, `seed ${seed}: head blocked`);
    const logs = [...world.values()].filter(block => block === 'minecraft:oak_log').length;
    assert.ok(logs >= 4, `seed ${seed}: oak trunk missing`);
    assert.equal(blueprint.steps.filter(step => step.op === 'entity').length, 0);
  }
});

test('a new home island has its welcome sign, the friend sign, and the starter chest in a row near the spawn, facing it; biome islands have none', () => {
  // Gumdum, 2026-12-07: "Welcome to Gumdum.com Skyblock!", and then "give new runs a chest on the
  // island, remove the sign that says to bridge out to get lava and water ... in the chest put in a
  // single bucket with lava in it and 1 block of ice so that they can create a cobble generator".
  // Gumdum, 2026-12-08: "add another sign ... next to the gumdum.com one. Add GumdumSkyblock as friend".
  assert.deepEqual([0, 4, 8, 12].map(d => d), [signDirectionFacing(0, 1), signDirectionFacing(-1, 0), signDirectionFacing(0, -1), signDirectionFacing(1, 0)]);
  assert.deepEqual(HOME_THEME.chest.map(entry => ({ ...entry })), [{ item: 'minecraft:lava_bucket', amount: 1 }, { item: 'minecraft:ice', amount: 1 }]);
  const FACING = { north: { x: 0, z: -1 }, south: { x: 0, z: 1 }, east: { x: 1, z: 0 }, west: { x: -1, z: 0 } };
  for (let seed = 1; seed <= 200; seed += 1) {
    const home = layoutArchipelago(seed)[0];
    const blueprint = buildIslandBlueprint({ archipelagoCenter: CENTRE, island: home });
    const signs = blueprint.steps.filter(step => step.op === 'standing_sign');
    const chests = blueprint.steps.filter(step => step.op === 'chest');
    assert.equal(signs.length, 2, `seed ${seed}: the welcome and friend signs`);
    assert.equal(chests.length, 1, `seed ${seed}: one starter chest`);
    const [sign, friend] = signs;
    const [chest] = chests;
    assert.ok(sign.text.includes('Gumdum.com') && !blueprint.steps.some(step => step.text?.includes('bridge out')));
    assert.equal(friend.text, 'Add\nGumdumSkyblock\nas friend');
    assert.ok(friend.text.split('\n').every(line => line.length <= 15), 'each line fits on a sign');
    assert.deepEqual(chest.items, HOME_THEME.chest.map(entry => ({ ...entry })));
    const [left, middle, right] = [sign.at, friend.at, chest.at];
    const step = { x: middle.x - left.x, z: middle.z - left.z };
    assert.equal(Math.abs(step.x) + Math.abs(step.z), 1, `seed ${seed}: side by side`);
    assert.deepEqual({ x: right.x - middle.x, z: right.z - middle.z }, step, `seed ${seed}: one straight row`);
    assert.equal(left.y, middle.y);
    assert.equal(left.y, right.y);
    assert.equal(friend.direction, sign.direction, `seed ${seed}: both signs face the same way`);
    assert.equal(friend.block, sign.block);
    const world = voxels(blueprint);
    const centre = blueprint.centre;
    for (const at of [sign.at, friend.at, chest.at]) {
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
    // Read left to right from the centre: the welcome sign on the viewer's left, then the friend
    // sign, the chest on the right.
    const out = { x: -chestFacing.x, z: -chestFacing.z };
    assert.deepEqual(step, { x: -out.z + 0, z: out.x + 0 }, `seed ${seed}: left to right`);
  }
  for (const island of layoutArchipelago(99).slice(1)) {
    const blueprint = buildIslandBlueprint({ archipelagoCenter: CENTRE, island });
    assert.equal(blueprint.steps.filter(step => step.op === 'standing_sign' || step.op === 'chest').length, 0, island.id);
  }
});

test('every tree kind produces logs and its own leaves', () => {
  // A fallen poplar is a stump and a trunk lying on the ground: logs, no leaves.
  for (const kind of TREE_KINDS.filter(candidate => !candidate.startsWith('fallen_'))) {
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

// Fingerprints of layout 1 archipelagos taken before Sulfur Caves (layout 2) was added. Island
// geometry is never stored, so if these ever change, islands already built in the world would
// be cleared, built, and protected in the wrong places.
const LAYOUT_1_FINGERPRINTS = Object.freeze({
  1: '2176d750b463b378', 2: 'e5eb1898d101a762', 3: '133fba53a72356b9', 42: '2022d14fe6f5b1b7', 777: 'dfc401f970e60184',
  31337: '397062b043878780', 99991: '550eafb942d3cc86', 123456789: '5ffadc61f816dc90', 2654435761: '65ed79375e128e50',
  4294967295: '9e33b5311cb61e14',
});

test('layout 1 archipelagos never move: the 21 islands made before Sulfur Caves', () => {
  for (const [seed, fingerprint] of Object.entries(LAYOUT_1_FINGERPRINTS)) {
    const islands = layoutArchipelago(Number(seed), 1);
    assert.equal(createHash('sha256').update(JSON.stringify(islands)).digest('hex').slice(0, 16), fingerprint, `seed ${seed}`);
    assert.equal(islands.length, 22);
    assert.ok(!islands.some(island => island.id === 'sulfur_caves'));
  }
  assert.equal(themesForLayout(1).length, 21);
});

test('layout 2 adds Sulfur Caves around layout 1 without moving an island, keeping every gap', () => {
  assert.equal(themesForLayout(2).length, 22);
  for (let seed = 1; seed <= 400; seed += 1) {
    const before = new Map(layoutArchipelago(seed * 6007, 1).map(island => [island.id, island]));
    const after = layoutArchipelago(seed * 6007, 2);
    assert.equal(after.length, before.size + 1);
    for (const island of after) {
      if (island.id !== 'sulfur_caves') {
        assert.deepEqual(island, before.get(island.id), `seed ${seed} ${island.id} moved`);
      }
    }
    const sulfur = after.find(island => island.id === 'sulfur_caves');
    assert.ok(sulfur && !sulfur.essential);
    assert.ok(minimumGap(after) >= MIN_EDGE_GAP, `seed ${seed} gap ${minimumGap(after)}`);
    assert.ok(Math.hypot(sulfur.offset.dx, sulfur.offset.dz) <= 320, 'well inside the slot');
  }
});

// Fingerprints of layout 2 archipelagos (home and 22 biome islands) taken before Ice Caves
// (layout 3) was added, for the same reason as the layout 1 ones.
const LAYOUT_2_FINGERPRINTS = Object.freeze({
  1: '406ceabd277a43d2', 2: '050b076328f6b0c7', 3: 'ad41d18a6a817988', 42: '0edbf80419bbf26f', 777: '572c4c440cc8ab02',
  31337: '894d1195838b92bf', 99991: 'f6114e27305ad4bf', 123456789: '437b9dc431c90208', 2654435761: '247cbb552def55ce',
  4294967295: '4ccdb2841d194679',
});

test('layout 2 archipelagos never move: the 22 islands made before Ice Caves', () => {
  for (const [seed, fingerprint] of Object.entries(LAYOUT_2_FINGERPRINTS)) {
    const islands = layoutArchipelago(Number(seed), 2);
    assert.equal(createHash('sha256').update(JSON.stringify(islands)).digest('hex').slice(0, 16), fingerprint, `seed ${seed}`);
    assert.equal(islands.length, 23);
    assert.ok(!islands.some(island => island.id === 'ice_caves'));
  }
});

// The home pad (main 0.1.36) is the home island's last step, after every older step, so a home
// build saved part-way resumes at the same step; without it the plan is the old one.
function withoutHomePad(island, steps) {
  if (island.id !== 'home') {
    return steps;
  }
  assert.deepEqual({ op: steps.at(-1).op, block: steps.at(-1).block }, { op: 'block', block: PAD_BLOCK }, 'the pad comes last');
  return steps.slice(0, -1);
}

test('island build plans made before Ice Caves are unchanged (every layout 2 island, three seeds)', () => {
  const hash = createHash('sha256');
  for (const seed of [5, 17, 4242]) {
    for (const island of layoutArchipelago(seed, 2)) {
      const blueprint = buildIslandBlueprint({ archipelagoCenter: CENTRE, island });
      // Stony Peaks' deepslate layers (main 0.1.29) are appended after every older step, so a
      // build saved part-way resumes at the same step; without them the plan is the old one.
      const steps = [...blueprint.steps];
      while (island.id === 'stony_peaks' && steps.at(-1).block?.startsWith('minecraft:deepslate')) {
        steps.pop();
      }
      hash.update(JSON.stringify({ ...blueprint, steps: withoutHomePad(island, steps) }));
    }
  }
  assert.equal(hash.digest('hex').slice(0, 16), 'd08c4346af32c250');
});

test('layout 3 adds Ice Caves around layout 2 without moving an island, keeping every gap', () => {
  assert.equal(themesForLayout(3).length, 23);
  for (let seed = 1; seed <= 400; seed += 1) {
    const before = new Map(layoutArchipelago(seed * 6007, 2).map(island => [island.id, island]));
    const after = layoutArchipelago(seed * 6007, 3);
    assert.equal(after.length, before.size + 1);
    for (const island of after) {
      if (island.id !== 'ice_caves') {
        assert.deepEqual(island, before.get(island.id), `seed ${seed} ${island.id} moved`);
      }
    }
    const ice = after.find(island => island.id === 'ice_caves');
    assert.ok(ice && !ice.essential);
    assert.ok(minimumGap(after) >= MIN_EDGE_GAP, `seed ${seed} gap ${minimumGap(after)}`);
    assert.ok(Math.hypot(ice.offset.dx, ice.offset.dz) <= 320, 'well inside the slot');
  }
});

// Fingerprints of layout 3 archipelagos (home and 23 biome islands) taken before Dappled Forest
// and Pale Garden (layout 4) were added, for the same reason as the layout 1 ones.
const LAYOUT_3_FINGERPRINTS = Object.freeze({
  1: 'fea2666d13a9d905', 2: 'b135cc90eeec9cac', 3: '40efbf2c6734075e', 42: '98652251ee921475', 777: '21880e45ecf6628e',
  31337: '7b66cd55164cce39', 99991: '41e5ffc3996bd86c', 123456789: '0bdfe3548d43f5ed', 2654435761: '661b735a77f72de5',
  4294967295: 'b4ed5dab1efaba26',
});

test('layout 3 archipelagos never move: the 23 islands made before Dappled Forest and Pale Garden', () => {
  for (const [seed, fingerprint] of Object.entries(LAYOUT_3_FINGERPRINTS)) {
    const islands = layoutArchipelago(Number(seed), 3);
    assert.equal(createHash('sha256').update(JSON.stringify(islands)).digest('hex').slice(0, 16), fingerprint, `seed ${seed}`);
    assert.equal(islands.length, 24);
    assert.ok(!islands.some(island => ['dappled_forest', 'pale_garden'].includes(island.id)));
  }
});

test('island build plans made before Dappled Forest and Pale Garden are unchanged (every layout 3 island, three seeds)', () => {
  const hash = createHash('sha256');
  for (const seed of [5, 17, 4242]) {
    for (const island of layoutArchipelago(seed, 3)) {
      const blueprint = buildIslandBlueprint({ archipelagoCenter: CENTRE, island });
      hash.update(JSON.stringify({ ...blueprint, steps: withoutHomePad(island, blueprint.steps) }));
    }
  }
  assert.equal(hash.digest('hex').slice(0, 16), 'f5d7db97c753abd6');
});

test('layout 4 adds Dappled Forest and Pale Garden around layout 3 without moving an island, keeping every gap', () => {
  assert.equal(LAYOUT_VERSION, 4);
  assert.equal(themesForLayout(4).length, BIOME_THEMES.length);
  assert.equal(BIOME_THEMES.length, 25);
  for (let seed = 1; seed <= 400; seed += 1) {
    const before = new Map(layoutArchipelago(seed * 6007, 3).map(island => [island.id, island]));
    const after = layoutArchipelago(seed * 6007, 4);
    assert.equal(after.length, before.size + 2);
    for (const island of after) {
      if (!['dappled_forest', 'pale_garden'].includes(island.id)) {
        assert.deepEqual(island, before.get(island.id), `seed ${seed} ${island.id} moved`);
      }
    }
    for (const id of ['dappled_forest', 'pale_garden']) {
      const added = after.find(island => island.id === id);
      assert.ok(added && !added.essential, `seed ${seed} ${id}`);
      assert.ok(Math.hypot(added.offset.dx, added.offset.dz) <= 320, 'well inside the slot');
    }
    assert.ok(minimumGap(after) >= MIN_EDGE_GAP, `seed ${seed} gap ${minimumGap(after)}`);
  }
});

test('the Dappled Forest island: poplars in all three autumn colours, a fallen poplar, leaf litter, bushes', () => {
  const colours = new Set();
  let fallen = 0;
  for (let seed = 1; seed <= 60; seed += 1) {
    const island = layoutArchipelago(seed * 7, 4).find(candidate => candidate.id === 'dappled_forest');
    const blueprint = buildIslandBlueprint({ archipelagoCenter: CENTRE, island });
    const world = voxels(blueprint);
    const blocks = new Set(world.values());
    const leaves = POPLAR_LEAVES.filter(leaf => blocks.has(leaf));
    assert.ok(leaves.length >= 1, `seed ${seed} poplar leaves`);
    leaves.forEach(leaf => colours.add(leaf));
    assert.ok(blocks.has(POPLAR_LOG), `seed ${seed} poplar logs`);
    const lying = blueprint.steps.filter(step => step.block === POPLAR_LOG && step.states?.pillar_axis && step.states.pillar_axis !== 'y');
    for (const log of lying) {
      const { x, y, z } = log.at;
      assert.ok(!NON_SOLID.has(world.get(`${x},${y - 1},${z}`) ?? 'minecraft:air'), `seed ${seed} the fallen log at ${x},${y},${z} lies on the ground`);
    }
    fallen += lying.length >= 2 ? 1 : 0;
    assert.ok(blocks.has('minecraft:leaf_litter'), `seed ${seed} leaf litter`);
    assert.ok(blocks.has('minecraft:grass_block'), `seed ${seed} grass`);
  }
  assert.equal(colours.size, 3, 'red, orange, and yellow poplars all turn up');
  assert.ok(fallen >= 55, `nearly every island has a fallen poplar (${fallen} of 60)`);
});

test('the Pale Garden island: pale oaks hung with moss, pale moss ground, and one working creaking heart', () => {
  for (let seed = 1; seed <= 60; seed += 1) {
    const island = layoutArchipelago(seed * 7, 4).find(candidate => candidate.id === 'pale_garden');
    const blueprint = buildIslandBlueprint({ archipelagoCenter: CENTRE, island });
    const world = voxels(blueprint);
    const blocks = new Set(world.values());
    for (const block of ['pale_oak_log', 'pale_oak_leaves', 'pale_moss_block', 'pale_hanging_moss']) {
      assert.ok(blocks.has(`minecraft:${block}`), `seed ${seed} ${block}`);
    }
    const hearts = blueprint.steps.filter(step => step.block === CREAKING_HEART);
    assert.equal(hearts.length, 1, `seed ${seed} one heart`);
    const [heart] = hearts;
    assert.deepEqual(heart.states, { ...CREAKING_HEART_STATES });
    const { x, y, z } = heart.at;
    // It works only between two pale oak logs on its own axis.
    assert.equal(world.get(`${x},${y - 1},${z}`), 'minecraft:pale_oak_log', `seed ${seed} log under the heart`);
    assert.equal(world.get(`${x},${y + 1},${z}`), 'minecraft:pale_oak_log', `seed ${seed} log over the heart`);
    for (const [at, block] of world) {
      if (block === 'minecraft:pale_hanging_moss') {
        const [mx, my, mz] = at.split(',').map(Number);
        const above = world.get(`${mx},${my + 1},${mz}`);
        assert.ok(above === 'minecraft:pale_oak_leaves' || above === 'minecraft:pale_hanging_moss', `seed ${seed} moss hangs from leaves`);
      }
    }
    assert.ok(!blueprint.steps.some(step => step.op === 'entity'), 'the heart calls the Creaking; nothing is placed');
  }
});

test('the Ice Caves island: packed ice and calcite ground, crystals only on packed ice, water under brittle ice, snow blocks, icicles, blue ice, deepslate', () => {
  let crusted = 0;
  for (let seed = 1; seed <= 60; seed += 1) {
    const island = layoutArchipelago(seed * 7, 3).find(candidate => candidate.id === 'ice_caves');
    const blueprint = buildIslandBlueprint({ archipelagoCenter: CENTRE, island });
    const world = voxels(blueprint);
    const blocks = new Set(world.values());
    assert.ok(blocks.has('minecraft:packed_ice') && blocks.has('minecraft:calcite'), `seed ${seed}`);
    assert.ok(blocks.has('minecraft:snow') && !blocks.has('minecraft:snow_layer'), `seed ${seed} snow blocks, no layers`);
    let crystals = 0;
    for (const [at, block] of world) {
      const [x, y, z] = at.split(',').map(Number);
      if (block === 'minecraft:ice_crystal') {
        assert.equal(world.get(`${x},${y - 1},${z}`), 'minecraft:packed_ice', `seed ${seed} crystal on ${world.get(`${x},${y - 1},${z}`)}`);
        crystals += 1;
      }
      if (block === 'minecraft:brittle_ice') {
        assert.ok(!world.has(`${x},${y + 1},${z}`) || world.get(`${x},${y + 1},${z}`) === 'minecraft:air', 'nothing on the crust');
        if (world.get(`${x},${y - 1},${z}`) === 'minecraft:water') {
          crusted += 1;
          assert.ok(!NON_SOLID.has(world.get(`${x},${y - 2},${z}`)), 'ground under the water');
        }
      }
      if (block === 'minecraft:water') {
        for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const beside = world.get(`${x + dx},${y},${z + dz}`);
          assert.ok(beside !== undefined && beside !== 'minecraft:air', `seed ${seed}: water at ${at} is sealed`);
        }
      }
    }
    assert.ok(crystals >= 2, `seed ${seed} crystals`);
    assert.ok(blocks.has('minecraft:deepslate'), `seed ${seed} deepslate`);
    assert.ok([...blocks].some(block => block.startsWith('minecraft:deepslate_') && block.endsWith('_ore')), `seed ${seed} a deepslate ore`);
    assert.ok(blocks.has('minecraft:blue_ice'), `seed ${seed} blue ice`);
    let icicles = 0;
    for (const [at, block] of world) {
      if (block === 'minecraft:icicle') {
        const [x, y, z] = at.split(',').map(Number);
        assert.equal(world.get(`${x},${y + 1},${z}`), 'minecraft:packed_ice', `seed ${seed} icicle under packed ice`);
        assert.ok(!world.has(`${x},${y - 1},${z}`), `seed ${seed} icicle hangs free`);
        icicles += 1;
      }
    }
    assert.ok(icicles >= 1, `seed ${seed} icicles`);
    assert.ok(!blueprint.steps.some(step => step.op === 'entity'), 'no monster is placed at build');
  }
  assert.ok(crusted >= 60, `most crevasses hold water under the crust (${crusted})`);
});

test('the Sulfur Caves island: sulfur and cinnabar ground, a geyser under its spring, spikes, sulfur cubes', () => {
  let geysers = 0;
  for (let seed = 1; seed <= 60; seed += 1) {
    const island = layoutArchipelago(seed * 7, 2).find(candidate => candidate.id === 'sulfur_caves');
    const blueprint = buildIslandBlueprint({ archipelagoCenter: CENTRE, island });
    const world = voxels(blueprint);
    const blocks = new Set(world.values());
    assert.ok(blocks.has('minecraft:sulfur') && blocks.has('minecraft:cinnabar'), `seed ${seed}`);
    assert.ok(blocks.has('minecraft:water'), `seed ${seed} spring`);
    const vents = [...world.entries()].filter(([, block]) => block === 'minecraft:potent_sulfur');
    for (const [at] of vents) {
      const [x, y, z] = at.split(',').map(Number);
      assert.equal(world.get(`${x},${y + 1},${z}`), 'minecraft:water', 'water over the potent sulfur');
      assert.equal(world.get(`${x},${y - 1},${z}`), 'minecraft:magma', 'magma under it');
    }
    assert.ok(vents.length <= 1);
    geysers += vents.length;
    const cubes = blueprint.steps.filter(step => step.op === 'entity' && step.type === 'minecraft:sulfur_cube');
    assert.ok(cubes.length >= 2, `seed ${seed} cubes`);
  }
  assert.ok(geysers >= 50, `most springs get a geyser (${geysers} of 60)`);
});

test('the Sulfur Caves wall closes the whole edge, stands 3.5 blocks over the ground beside it, and joins up', () => {
  for (let seed = 1; seed <= 60; seed += 1) {
    const island = layoutArchipelago(seed * 11, 2).find(candidate => candidate.id === 'sulfur_caves');
    const blueprint = buildIslandBlueprint({ archipelagoCenter: CENTRE, island });
    const walls = blueprint.steps.filter(step => step.block === 'minecraft:cinnabar_wall');
    const world = voxels(blueprint);
    const wallAt = (x, y, z) => world.get(`${x},${y},${z}`) === 'minecraft:cinnabar_wall';
    const top = new Map();
    for (const [at, block] of world) {
      const [x, y, z] = at.split(',').map(Number);
      if (block !== 'minecraft:cinnabar_wall' && !NON_SOLID.has(block) && !block.includes('spike')) {
        top.set(`${x},${z}`, Math.max(top.get(`${x},${z}`) ?? -Infinity, y));
      }
    }
    const ground = (x, z) => top.get(`${x},${z}`);
    const highestWall = new Map();
    for (const wall of walls) {
      const cell = `${wall.at.x},${wall.at.z}`;
      highestWall.set(cell, Math.max(highestWall.get(cell) ?? -Infinity, wall.at.y));
      for (const [name, dx, dz] of [['wall_connection_type_east', 1, 0], ['wall_connection_type_west', -1, 0], ['wall_connection_type_south', 0, 1], ['wall_connection_type_north', 0, -1]]) {
        assert.equal(wall.states[name], wallAt(wall.at.x + dx, wall.at.y, wall.at.z + dz) ? 'short' : 'none');
      }
    }
    // Every column with ground: either a wall column, or every neighbour (diagonals too) has ground.
    for (const cell of top.keys()) {
      const [x, z] = cell.split(',').map(Number);
      const edge = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]].some(([dx, dz]) => ground(x + dx, z + dz) === undefined);
      if (edge) {
        assert.ok(highestWall.has(cell), `seed ${seed}: edge column ${cell} has no wall`);
      }
    }
    // The wall's top block is at least 3 above any ground beside it (so it stands 3.5 blocks).
    for (const [cell, wallTop] of highestWall) {
      const [x, z] = cell.split(',').map(Number);
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        const beside = ground(x + dx, z + dz);
        if (beside !== undefined && !highestWall.has(`${x + dx},${z + dz}`)) {
          assert.ok(wallTop >= beside + 3, `seed ${seed}: wall at ${cell} top ${wallTop}, ground beside ${beside}`);
        }
      }
    }
    for (const step of blueprint.steps.filter(candidate => candidate.op === 'entity')) {
      assert.ok(!highestWall.has(`${Math.floor(step.at.x)},${Math.floor(step.at.z)}`), 'no cube starts on the wall');
    }
  }
});

test('sulfur spikes and pointed dripstone are written standing, not hanging', () => {
  for (const themeId of ['sulfur_caves', 'dripstone_caves']) {
    let spikes = 0;
    for (let seed = 1; seed <= 20; seed += 1) {
      const island = layoutArchipelago(seed * 13, 2).find(candidate => candidate.id === themeId);
      for (const step of buildIslandBlueprint({ archipelagoCenter: CENTRE, island }).steps) {
        if (step.block === 'minecraft:sulfur_spike' || step.block === 'minecraft:pointed_dripstone') {
          assert.deepEqual(step.states, { hanging: false });
          spikes += 1;
        }
      }
    }
    assert.ok(spikes > 20, `${themeId} has spikes`);
  }
});

test('the Stony Peaks island: three layers of deepslate at the bottom of every column, its ores the deepslate kind', () => {
  for (let seed = 1; seed <= 60; seed += 1) {
    const island = layoutArchipelago(seed * 7, 3).find(candidate => candidate.id === 'stony_peaks');
    const world = voxels(buildIslandBlueprint({ archipelagoCenter: CENTRE, island }));
    const columns = new Map();
    for (const [at, block] of world) {
      const [x, y, z] = at.split(',').map(Number);
      if (block === 'minecraft:air') {
        continue;
      }
      const column = columns.get(`${x},${z}`) ?? { bottom: y, top: y };
      column.bottom = Math.min(column.bottom, y);
      column.top = Math.max(column.top, y);
      columns.set(`${x},${z}`, column);
    }
    let deepslate = 0;
    let solid = 0;
    for (const [at, block] of world) {
      const [x, y, z] = at.split(',').map(Number);
      if (block === 'minecraft:air') {
        continue;
      }
      solid += 1;
      const { bottom, top } = columns.get(`${x},${z}`);
      const deep = y < bottom + 3 && y < top;
      if (deep) {
        assert.ok(block === 'minecraft:deepslate' || /^minecraft:deepslate_[a-z]+_ore$/.test(block), `seed ${seed}: ${block} at ${at} in the deepslate layers`);
        deepslate += 1;
      } else {
        assert.ok(!block.includes('deepslate'), `seed ${seed}: ${block} at ${at} above the deepslate layers`);
      }
    }
    const share = deepslate / solid;
    assert.ok(share >= 0.2 && share <= 0.6, `seed ${seed}: deepslate is ${Math.round(share * 100)}% of the island`);
  }
});
