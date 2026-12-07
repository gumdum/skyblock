import test from 'node:test';
import assert from 'node:assert/strict';

import { createWorldClock } from './world-clock.js';

test('the day clock follows the sky, so a night slept through counts', () => {
  const sky = { day: 4, timeOfDay: 12000, absolute: 108000 };
  const world = {
    getDay: () => sky.day,
    getTimeOfDay: () => sky.timeOfDay,
    getAbsoluteTime: () => sky.absolute,
  };
  const clock = createWorldClock({ world, system: { currentTick: 0 } });
  assert.equal(clock.day(), 4.5);

  // Sleeping jumps to the next morning without adding to absolute time.
  sky.day = 5;
  sky.timeOfDay = 0;
  assert.equal(clock.day(), 5);
});

test('the day clock reads 0 when the world cannot say', () => {
  const clock = createWorldClock({ world: { getDay: () => { throw new Error('not ready'); } }, system: {} });
  assert.equal(clock.day(), 0);
});
