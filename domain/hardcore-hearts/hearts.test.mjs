import test from 'node:test';
import assert from 'node:assert/strict';

import { heartRow, HeartKind } from './heart-row.js';

const vitals = (health, extra = {}) => ({ health, maxHealth: 20, poisoned: false, withered: false, absorbing: false, ...extra });

test('only Hardcore players get a heart row', () => {
  assert.equal(heartRow({ mode: 'survival', vitals: vitals(20) }), null);
  assert.equal(heartRow({ mode: null, vitals: vitals(20) }), null);
  assert.ok(heartRow({ mode: 'hardcore', vitals: vitals(20) }));
});

test('hearts fill like vanilla: full, one half heart, then empty', () => {
  assert.deepEqual([...heartRow({ mode: 'hardcore', vitals: vitals(20) }).slots], Array(10).fill('full'));
  assert.deepEqual([...heartRow({ mode: 'hardcore', vitals: vitals(7) }).slots], ['full', 'full', 'full', 'half', ...Array(6).fill('empty')]);
  assert.deepEqual([...heartRow({ mode: 'hardcore', vitals: vitals(0.3) }).slots], ['half', ...Array(9).fill('empty')], 'any health shows half a heart');
  assert.deepEqual([...heartRow({ mode: 'hardcore', vitals: vitals(0) }).slots], Array(10).fill('empty'));
});

test('poison beats wither; absorption and extra max health fall back to vanilla', () => {
  assert.equal(heartRow({ mode: 'hardcore', vitals: vitals(10, { poisoned: true, withered: true }) }).kind, HeartKind.POISON);
  assert.equal(heartRow({ mode: 'hardcore', vitals: vitals(10, { withered: true }) }).kind, HeartKind.WITHER);
  assert.equal(heartRow({ mode: 'hardcore', vitals: vitals(10, { absorbing: true }) }), null);
  assert.equal(heartRow({ mode: 'hardcore', vitals: vitals(10, { maxHealth: 28 }) }), null);
});
