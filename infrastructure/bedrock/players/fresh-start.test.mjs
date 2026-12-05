import test from 'node:test';
import assert from 'node:assert/strict';

import { ENDER_CHEST_SLOTS, createFreshStart } from './fresh-start.js';

function fakePlayer({ attributes = true } = {}) {
  const state = {
    cleared: false, unequipped: [], level: 12, commands: 0, effects: ['poison', 'hunger'], burning: true,
    health: 6, hunger: 4, saturation: 0, exhaustion: 3.5, added: [],
  };
  const attribute = (key, max, fallback) => ({
    resetToMaxValue: () => { state[key] = max; },
    resetToDefaultValue: () => { state[key] = fallback; },
  });
  const components = {
    'minecraft:inventory': { container: { clearAll: () => { state.cleared = true; } } },
    'minecraft:equippable': { setEquipment: slot => state.unequipped.push(slot) },
    'minecraft:health': attribute('health', 20, 20),
    ...(attributes ? {
      'minecraft:player.hunger': attribute('hunger', 20, 20),
      'minecraft:player.saturation': attribute('saturation', 20, 5),
      'minecraft:player.exhaustion': attribute('exhaustion', 20, 0),
    } : {}),
  };
  return {
    name: 'Ann',
    state,
    getComponent: id => components[id],
    resetLevel: () => { state.level = 0; },
    runCommand: () => { state.commands += 1; return { successCount: 1 }; },
    getEffects: () => state.effects.map(typeId => ({ typeId })),
    removeEffect: typeId => { state.effects = state.effects.filter(id => id !== typeId); },
    extinguishFire: () => { state.burning = false; },
    addEffect: (id, duration, options) => { state.added.push({ id, duration, ...options }); },
  };
}

test('Start Over empties the player and gives them full health and hunger', () => {
  const player = fakePlayer();
  const cleared = createFreshStart({ log: null }).wipe(player);
  assert.deepEqual(Object.values(cleared), Object.values(cleared).map(() => true));
  const { state } = player;
  assert.equal(state.cleared, true);
  assert.equal(state.unequipped.length, 5);
  assert.equal(state.level, 0);
  assert.equal(state.commands, ENDER_CHEST_SLOTS);
  assert.deepEqual(state.effects, [], 'no poison or hunger effect carried over');
  assert.equal(state.burning, false);
  assert.equal(state.health, 20, 'full health');
  assert.equal(state.hunger, 20, 'full hunger');
  assert.equal(state.saturation, 5, 'the saturation a new player has');
  assert.equal(state.exhaustion, 0);
});

test('without the hunger attributes, a moment of Saturation fills hunger instead', () => {
  const player = fakePlayer({ attributes: false });
  const warnings = [];
  const cleared = createFreshStart({ log: { warn: text => warnings.push(text) } }).wipe(player);
  assert.equal(cleared.hunger, true);
  assert.deepEqual(player.state.added, [{ id: 'saturation', duration: 1, amplifier: 255, showParticles: false }]);
  assert.equal(player.state.health, 20);
  assert.deepEqual(warnings, []);
});

test('one part failing never stops the rest', () => {
  const player = fakePlayer();
  player.getEffects = () => { throw new Error('no effects here'); };
  const warnings = [];
  const cleared = createFreshStart({ log: { warn: text => warnings.push(text) } }).wipe(player);
  assert.equal(cleared.effects, false);
  assert.equal(cleared.health, true);
  assert.equal(player.state.hunger, 20);
  assert.equal(warnings.length, 1);
});
