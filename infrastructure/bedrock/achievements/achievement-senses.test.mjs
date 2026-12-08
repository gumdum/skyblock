import test from 'node:test';
import assert from 'node:assert/strict';
import { createAchievementSenses } from './achievement-senses.js';
import { Evidence } from '../../../domain/achievements/achievement-rules.js';

// A dimension shaped like the overworld: getBlock throws outside -64..319, as Bedrock does.
function overworld(blocks = {}) {
  return {
    id: 'minecraft:overworld',
    heightRange: { min: -64, max: 320 },
    getBlock(location) {
      if (location.y < -64 || location.y >= 320) {
        throw new Error('LocationOutOfWorldBoundariesError');
      }
      return { typeId: blocks[Math.floor(location.y)] ?? 'minecraft:air' };
    },
  };
}

function playerAt(y, dimension) {
  return {
    id: 'p1',
    name: 'Tester',
    location: { x: 4091, y, z: -2044 },
    dimension,
    getHeadLocation: () => ({ x: 4091, y: y + 1.6, z: -2044 }),
    getComponent: () => undefined,
    getEffects: () => [],
  };
}

function senses(players) {
  const recorded = [];
  const warnings = [];
  let interval;
  const world = { getPlayers: () => players, afterEvents: new Proxy({}, { get: () => ({ subscribe() {} }) }) };
  const system = { runInterval: (callback) => { interval = callback; } };
  const log = { warn: message => warnings.push(message) };
  const sink = { record: (playerId, evidence) => recorded.push({ playerId, evidence }), itemDropped() {}, mobAppeared() {} };
  const made = createAchievementSenses({ world, system, log, sink });
  made.start();
  return { made, recorded, warnings, second: () => interval() };
}

test('a player below the world is looked at without a warning', () => {
  const player = playerAt(-104, overworld());
  const { made, recorded, warnings, second } = senses([player]);
  assert.equal(made.look(player).inLava, false);
  second();
  assert.deepEqual(warnings, []);
  assert.equal(recorded.filter(({ evidence }) => evidence.kind === Evidence.LOOK).length, 1);
});

test('minutes played still count for a player below the world', () => {
  const { recorded, warnings, second } = senses([playerAt(-104, overworld())]);
  for (let i = 0; i < 60; i += 1) {
    second();
  }
  assert.deepEqual(warnings, []);
  assert.equal(recorded.filter(({ evidence }) => evidence.kind === Evidence.PLAYED).length, 1);
});

test('lava and water inside the world are still seen', () => {
  const player = playerAt(10, overworld({ 10: 'minecraft:lava', 11: 'minecraft:water' }));
  const { made, recorded, second } = senses([player]);
  assert.equal(made.look(player).inLava, true);
  second();
  assert.equal(recorded.filter(({ evidence }) => evidence.kind === Evidence.UNDERWATER).length, 1);
});
