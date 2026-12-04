import test from 'node:test';
import assert from 'node:assert/strict';

import { spiralCoordinate, spiralIndex, slotAt, slotCenter, SLOT_SPACING } from './archipelago-slots.js';

test('spiralIndex inverts spiralCoordinate for the first few thousand slots', () => {
  for (let slot = 0; slot < 5000; slot += 1) {
    const { x, z } = spiralCoordinate(slot);
    assert.equal(spiralIndex(x, z), slot, `slot ${slot} at ${x},${z}`);
  }
});

test('slotAt covers each slot square edge to edge, and far-out cells still resolve', () => {
  for (const slot of [1, 2, 7, 25, 400]) {
    const centre = slotCenter(slot);
    const half = SLOT_SPACING / 2;
    assert.equal(slotAt(centre), slot);
    assert.equal(slotAt({ x: centre.x - half, z: centre.z + half - 0.01 }), slot);
    assert.notEqual(slotAt({ x: centre.x + half, z: centre.z }), slot, 'the far edge belongs to the neighbour');
  }
  assert.equal(slotAt({ x: 3, z: -40 }), 0, 'the lobby square is slot 0');
  assert.ok(Number.isInteger(slotAt({ x: 29_000_000, z: -29_000_000 })));
});
