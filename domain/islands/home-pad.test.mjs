import test from 'node:test';
import assert from 'node:assert/strict';

import {
  Cell, LANDING_REACH, LANDING_RISE, LandingStatus, PAD_BLOCK, cellOf, findLanding, isSafeLanding, landingBounds, landingCandidates, mayBecomePad,
  padUnder, standOn,
} from './home-pad.js';
import { createArchipelago, normalizeArchipelago, withPad } from '../ownership/archipelago.js';

const M = id => `minecraft:${id}`;
const PAD = { x: 100, y: 64, z: -40 };

// A small world: grass ground at y 64 round the pad, air above, unloaded outside `loaded`.
function world({ loaded = () => true } = {}) {
  const blocks = new Map();
  const at = (x, y, z) => `${x},${y},${z}`;
  for (let dx = -8; dx <= 8; dx += 1) {
    for (let dz = -8; dz <= 8; dz += 1) {
      blocks.set(at(PAD.x + dx, 64, PAD.z + dz), M('grass_block'));
    }
  }
  blocks.set(at(PAD.x, PAD.y, PAD.z), PAD_BLOCK);
  const reads = [];
  return {
    set: (x, y, z, id) => blocks.set(at(x, y, z), id),
    reads,
    typeAt: position => {
      reads.push(position);
      return loaded(position) ? blocks.get(at(position.x, position.y, position.z)) ?? M('air') : null;
    },
  };
}

test('blocks: air, water, hazards, things you walk through, and everything else solid', () => {
  assert.equal(cellOf(M('air')), Cell.AIR);
  assert.equal(cellOf(M('flowing_water')), Cell.WATER);
  for (const id of ['lava', 'flowing_lava', 'fire', 'soul_fire', 'magma', 'campfire', 'cactus', 'sweet_berry_bush', 'powder_snow']) {
    assert.equal(cellOf(M(id)), Cell.HAZARD, id);
  }
  for (const id of ['short_grass', 'poppy', 'torch', 'soul_torch', 'oak_sapling', 'white_carpet', 'rail', 'snow_layer', 'oak_button']) {
    assert.equal(cellOf(M(id)), Cell.PASSABLE, id);
  }
  for (const id of ['cobblestone', 'bedrock', 'oak_planks', 'chest', 'oak_slab', 'glass']) {
    assert.equal(cellOf(M(id)), Cell.SOLID, id);
  }
  assert.equal(cellOf(null), null, 'an unloaded chunk is unknown, not air');
});

test('the pad sits under the spawn, and players stand in the middle of its top', () => {
  assert.deepEqual(padUnder({ x: 100.5, y: 65, z: -39.5 }), PAD);
  assert.deepEqual(standOn(PAD), { x: 100.5, y: 65, z: -39.5 });
});

test('a clear pad is safe; one in a cobblestone generator is not', () => {
  const clear = world();
  const cellAt = position => cellOf(clear.typeAt(position));
  assert.equal(isSafeLanding(cellAt, PAD), true);
  assert.equal(isSafeLanding(cellAt, { ...PAD, y: 63 }), false, 'inside the ground');

  // The generator Gumdum was fried in: lava flowing beside the spot, cobblestone on it.
  const generator = world();
  generator.set(PAD.x + 1, 65, PAD.z, M('flowing_lava'));
  assert.equal(isSafeLanding(position => cellOf(generator.typeAt(position)), PAD), false, 'lava beside the feet');
  const covered = world();
  covered.set(PAD.x, 65, PAD.z, M('cobblestone'));
  assert.equal(isSafeLanding(position => cellOf(covered.typeAt(position)), PAD), false, 'built over');
  const above = world();
  above.set(PAD.x, 67, PAD.z, M('lava'));
  assert.equal(isSafeLanding(position => cellOf(above.typeAt(position)), PAD), false, 'lava over the head');
  const water = world();
  water.set(PAD.x - 1, 65, PAD.z, M('water'));
  water.set(PAD.x, 66, PAD.z, M('torch'));
  assert.equal(isSafeLanding(position => cellOf(water.typeAt(position)), PAD), true, 'water beside you and a torch overhead are harmless');
});

test('landing: on the pad when it is clear, otherwise the nearest safe spot, never blind', () => {
  const clear = world();
  assert.deepEqual(findLanding(clear.typeAt, PAD), { status: LandingStatus.FOUND, floor: PAD, onPad: true });

  const generator = world();
  generator.set(PAD.x, 65, PAD.z, M('lava'));
  generator.set(PAD.x + 1, 65, PAD.z, M('cobblestone'));
  generator.set(PAD.x - 1, 65, PAD.z, M('water'));
  const beside = findLanding(generator.typeAt, PAD);
  assert.equal(beside.status, LandingStatus.FOUND);
  assert.equal(beside.onPad, false);
  assert.ok(Math.hypot(beside.floor.x - PAD.x, beside.floor.z - PAD.z) <= 2, 'right next to it');
  assert.ok(isSafeLanding(position => cellOf(generator.typeAt(position)), beside.floor));

  // A pad on a raised floor the player built: a step up is still near.
  const raised = world();
  raised.set(PAD.x, 65, PAD.z, M('lava'));
  for (let dx = -8; dx <= 8; dx += 1) {
    for (let dz = -8; dz <= 8; dz += 1) {
      if (dx || dz) {
        raised.set(PAD.x + dx, 65, PAD.z + dz, M('oak_planks'));
      }
    }
  }
  const up = findLanding(raised.typeAt, PAD);
  assert.equal(up.floor.y, 65);

  const unknown = world({ loaded: position => position.x !== PAD.x });
  assert.deepEqual(findLanding(unknown.typeAt, PAD), { status: LandingStatus.WAIT }, 'the pad unread: load it first');

  const buried = world();
  for (let dx = -8; dx <= 8; dx += 1) {
    for (let dz = -8; dz <= 8; dz += 1) {
      for (let y = 65; y <= 72; y += 1) {
        buried.set(PAD.x + dx, y, PAD.z + dz, M('stone'));
      }
    }
  }
  assert.deepEqual(findLanding(buried.typeAt, PAD), { status: LandingStatus.NONE });
});

test('landing reads each block once, nearest columns first, and stays inside its bounds', () => {
  const candidates = landingCandidates(PAD);
  assert.deepEqual(candidates[0], PAD);
  assert.deepEqual(candidates.slice(1, 1 + 2 * LANDING_RISE).map(floor => floor.y - PAD.y), [1, -1, 2, -2, 3, -3]);
  const distance = floor => Math.hypot(floor.x - PAD.x, floor.z - PAD.z);
  assert.ok(candidates.every((floor, index) => index === 0 || distance(floor) >= distance(candidates[index - 1])));
  assert.ok(candidates.every(floor => distance(floor) <= LANDING_REACH));

  const buried = world();
  for (let dx = -8; dx <= 8; dx += 1) {
    for (let dz = -8; dz <= 8; dz += 1) {
      buried.set(PAD.x + dx, 65, PAD.z + dz, M('stone'));
      buried.set(PAD.x + dx, 66, PAD.z + dz, M('stone'));
    }
  }
  findLanding(buried.typeAt, PAD);
  const keys = buried.reads.map(({ x, y, z }) => `${x},${y},${z}`);
  assert.equal(new Set(keys).size, keys.length, 'no block read twice');
  const { min, max } = landingBounds(PAD);
  assert.ok(buried.reads.every(({ x, y, z }) => x >= min.x && x <= max.x && y >= min.y && y <= max.y && z >= min.z && z <= max.z));
});

test('only plain ground may become a pad on an older island', () => {
  for (const id of ['grass_block', 'dirt', 'stone', 'cobblestone', 'sand', 'bedrock']) {
    assert.equal(mayBecomePad(M(id)), true, id);
  }
  for (const id of ['diamond_block', 'chest', 'oak_planks', 'crafting_table', 'glass', 'air']) {
    assert.equal(mayBecomePad(M(id)), false, id);
  }
});

test('an archipelago keeps its pad once recorded, and none before', () => {
  const archipelago = createArchipelago({ slot: 7, ownerId: 'p', ownerName: 'Pat', seed: 3, createdDay: 0 });
  assert.equal(archipelago.pad, null);
  const placed = withPad(archipelago, PAD);
  assert.deepEqual(placed.pad, PAD);
  assert.deepEqual(normalizeArchipelago(JSON.parse(JSON.stringify(placed))), placed);
  assert.equal(normalizeArchipelago({ ...archipelago, pad: { x: 1.5, y: 2, z: 3 } }).pad, null);
});
