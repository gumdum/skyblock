import test from 'node:test';
import assert from 'node:assert/strict';

import { createHardcoreViewing } from './hardcore-viewing/hardcore-viewing.js';
import { createArchipelago, retire, markCleared } from '../../domain/ownership/archipelago.js';
import { slotCenter } from '../../domain/island-grid/archipelago-slots.js';
import { homeSpawnOf } from '../services/archipelago-geometry.js';
import { VIEW_LIFT, normalizeViewer } from '../../domain/players/hardcore-viewing.js';

const OVERWORLD = 'minecraft:overworld';

function setup() {
  const saved = new Map();
  const archipelago = retire(createArchipelago({ slot: 7, ownerId: 'p', ownerName: 'Pat', seed: 99, createdDay: 1 }), 1000);
  const store = new Map([[7, archipelago]]);
  const viewing = createHardcoreViewing({
    archipelagos: { get: slot => store.get(slot) ?? null, save: value => store.set(value.slot, value), listUnfinished: () => [] },
    viewers: { get: id => saved.get(id) ?? null, save: viewer => saved.set(viewer.playerId, viewer), remove: id => saved.delete(id) },
  });
  return { viewing, saved, store, archipelago };
}

test('a Hardcore death offers a look round the old islands; starting puts the player above their old home', () => {
  const { viewing, archipelago } = setup();
  assert.equal(viewing.canView('p'), false, 'nothing offered yet');
  viewing.offer('p', 7);
  assert.equal(viewing.canView('p'), true);
  assert.equal(viewing.isViewing('p'), false);
  const { at } = viewing.start('p');
  const home = homeSpawnOf(archipelago);
  assert.deepEqual({ ...at }, { x: home.x, y: home.y + VIEW_LIFT, z: home.z });
  assert.equal(viewing.isViewing('p'), true);
  assert.equal(viewing.canView('p'), false, 'already viewing');
  assert.deepEqual({ ...viewing.viewPoint('p') }, { ...at }, 'a rejoin carries on');
});

test('a viewer stays over their own old square, and a new run ends viewing', () => {
  const { viewing } = setup();
  viewing.offer('p', 7);
  const { at } = viewing.start('p');
  const centre = slotCenter(7);
  assert.equal(viewing.returnPoint('p', { x: centre.x + 50, y: 200, z: centre.z - 50 }, OVERWORLD), null, 'anywhere in the square, at any height');
  assert.deepEqual({ ...viewing.returnPoint('p', slotCenter(8), OVERWORLD) }, { ...at }, 'someone else\'s square sends them back');
  assert.deepEqual({ ...viewing.returnPoint('p', { x: centre.x, y: 64, z: centre.z }, 'minecraft:nether') }, { ...at });
  assert.equal(viewing.end('p'), true, 'was viewing');
  assert.equal(viewing.isViewing('p'), false);
  assert.equal(viewing.end('p'), false);
});

test('nothing to view once the old islands are cleared; bad records are ignored', () => {
  const { viewing, store } = setup();
  viewing.offer('p', 7);
  store.set(7, markCleared(store.get(7)));
  assert.equal(viewing.canView('p'), false);
  assert.throws(() => viewing.start('p'), /already gone/);
  assert.equal(normalizeViewer({ playerId: 'p', slot: 0, state: 'viewing' }), null, 'never the lobby');
  assert.equal(normalizeViewer({ playerId: 'p', slot: 3, state: 'flying' }), null);
});
