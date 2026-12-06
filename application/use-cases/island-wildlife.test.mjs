import test from 'node:test';
import assert from 'node:assert/strict';

import { createIslandWildlife } from './island-wildlife/island-wildlife.js';
import { createArchipelago } from '../../domain/ownership/archipelago.js';
import { slotCenter, slotAt } from '../../domain/island-grid/archipelago-slots.js';
import { islandsOf } from '../services/archipelago-geometry.js';
import { WILDLIFE, islandOwningSpot, wildlifeOf } from '../../domain/islands/island-wildlife.js';
import { createRandom } from '../../domain/shared/value-objects/seeded-random.js';

const OVERWORLD = 'minecraft:overworld';

function setup({ ground = 'minecraft:grass_block', time = 1000, animals = [], retired = false } = {}) {
  const archipelago = { ...createArchipelago({ slot: 5, ownerId: 'p', ownerName: 'Pat', seed: 1234, createdDay: 1 }), retired };
  const centre = slotCenter(5);
  const state = {
    players: [{ id: 'p', position: { x: centre.x + 0.5, y: 64, z: centre.z + 0.5 }, dimensionId: OVERWORLD }],
    animals: [...animals],
    spawned: [],
  };
  const wildlife = createIslandWildlife({
    archipelagos: { get: slot => (slot === 5 ? archipelago : null), save() {}, listUnfinished: () => [] },
    random: createRandom(7),
    wildlifeWorld: {
      players: () => state.players,
      topBlock: () => ({ typeId: ground, y: 63 }),
      lightAt: () => 15,
      timeOfDay: () => time,
      animalsNear: (position, radius, types) => state.animals.filter(found => types.includes(found.typeId)),
      spawn(typeId, location, options) {
        state.spawned.push({ typeId, location, options });
        state.animals.push({ typeId, position: location });
        return true;
      },
    },
  });
  return { wildlife, state, archipelago, centre };
}

test('one herd of the spot\'s island animals, at least 24 blocks from every player', () => {
  const { wildlife, state, archipelago, centre } = setup();
  const [herd] = wildlife.tick();
  assert.ok(herd, 'a herd was added');
  assert.equal(state.spawned.length, herd.count);
  const at = herd.at;
  assert.equal(slotAt(at), 5);
  const island = islandOwningSpot(at, centre, islandsOf(archipelago));
  assert.equal(herd.islandId, island.id);
  assert.ok(wildlifeOf(island.themeId).some(entry => entry.type === herd.type), `${herd.type} belongs on ${island.themeId}`);
  assert.equal(at.y, 64, 'standing on the top block');
  const player = state.players[0].position;
  const reach = Math.hypot(at.x - player.x, at.y - player.y, at.z - player.z);
  assert.ok(reach >= WILDLIFE.nearest && reach <= WILDLIFE.farthest + 2, `spawned ${reach} away`);
  assert.equal(wildlife.tick().length <= 1, true, 'one herd per player per look');
});

test('nothing at night, on bare stone, on a retired archipelago, or in the lobby', () => {
  assert.deepEqual(setup({ time: 18000 }).wildlife.tick(), []);
  assert.deepEqual(setup({ ground: 'minecraft:stone' }).wildlife.tick(), []);
  assert.deepEqual(setup({ retired: true }).wildlife.tick(), []);
  const lobby = setup();
  lobby.state.players[0].position = { x: 0.5, y: 64, z: 0.5 };
  assert.deepEqual(lobby.wildlife.tick(), []);
});

test('an island at its cap gets nothing; others still fill up to it and stop', () => {
  const { wildlife, state, archipelago, centre } = setup();
  const islands = islandsOf(archipelago);
  // Fill every island with its own animals up to the cap.
  for (const island of islands) {
    const own = wildlifeOf(island.themeId).find(entry => entry.medium === 'land');
    for (let index = 0; own && index < WILDLIFE.cap.land; index += 1) {
      state.animals.push({ typeId: own.type, position: { x: centre.x + island.offset.dx, y: 64, z: centre.z + island.offset.dz } });
    }
  }
  for (let round = 0; round < 20; round += 1) {
    assert.deepEqual(wildlife.tick(), [], 'every island is full');
  }
  // An island that lost its animals fills back up to the cap, and then stops.
  const empty = setup();
  for (let round = 0; round < 400; round += 1) {
    empty.wildlife.tick();
  }
  const perIsland = new Map();
  for (const spawned of empty.state.spawned) {
    const island = islandOwningSpot(spawned.location, empty.centre, islandsOf(empty.archipelago));
    perIsland.set(island.id, (perIsland.get(island.id) ?? 0) + 1);
  }
  assert.ok(perIsland.size >= 2, 'more than one island near the player got animals');
  for (const [islandId, count] of perIsland) {
    assert.ok(count <= WILDLIFE.cap.land, `${islandId} has ${count}`);
  }
});
