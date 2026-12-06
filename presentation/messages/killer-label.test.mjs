import test from 'node:test';
import assert from 'node:assert/strict';
import { killerOf, mobLabel, readableType } from './killer-label.js';

test('the Herald names what killed a player', () => {
  assert.equal(readableType('minecraft:cave_spider'), 'Cave Spider');
  assert.equal(mobLabel('minecraft:zombie'), 'a Zombie');
  assert.equal(mobLabel('minecraft:enderman'), 'an Enderman');
  assert.equal(mobLabel('minecraft:ender_dragon'), 'the Ender Dragon');
  assert.equal(mobLabel('minecraft:wolf', 'Rex'), 'Rex');
  assert.deepEqual(killerOf({ cause: 'projectile', damagingEntity: { typeId: 'minecraft:skeleton', nameTag: '' }, damagingProjectile: { typeId: 'minecraft:arrow' } }), { killer: 'a Skeleton', killerIsPlayer: false });
  assert.deepEqual(killerOf({ cause: 'entityAttack', damagingEntity: { typeId: 'minecraft:player', name: 'Drizzle' } }), { killer: 'Drizzle', killerIsPlayer: true });
  assert.deepEqual(killerOf({ cause: 'projectile', damagingProjectile: { typeId: 'minecraft:arrow' } }), { killer: 'an Arrow', killerIsPlayer: false });
  assert.deepEqual(killerOf({ cause: 'void' }), {});
  assert.deepEqual(killerOf(undefined), {});
});
