import test from 'node:test';
import assert from 'node:assert/strict';

import { createDailyReminder } from './daily-reminder.js';

const ready = { hasIsland: true, dailyAvailable: true };

test('the reminder waits for the player to settle, shows once, then clears', () => {
  const reminder = createDailyReminder({ delayTicks: 200, showTicks: 600 });
  assert.equal(reminder.check('p', 0, ready).announce, false);
  assert.equal(reminder.check('p', 199, ready).announce, false, 'not during arrival');
  assert.deepEqual(reminder.check('p', 200, ready), { announce: true, hud: true, clear: false });
  assert.deepEqual(reminder.check('p', 500, ready), { announce: false, hud: true, clear: false });
  assert.deepEqual(reminder.check('p', 800, ready), { announce: false, hud: false, clear: true });
  assert.deepEqual(reminder.check('p', 900, ready), { announce: false, hud: false, clear: false }, 'cleared once');
  assert.equal(reminder.check('p', 5000, ready).announce, false, 'once per session');
});

test('claiming clears the line, and nothing shows without an island or a waiting reward', () => {
  const reminder = createDailyReminder({ delayTicks: 10, showTicks: 600 });
  assert.equal(reminder.check('p', 0, { hasIsland: false, dailyAvailable: false }).announce, false);
  reminder.check('p', 5, ready);
  assert.equal(reminder.check('p', 15, ready).announce, true, 'the delay counts from having an island');
  assert.deepEqual(reminder.check('p', 20, { hasIsland: true, dailyAvailable: false }), { announce: false, hud: false, clear: true });

  const claimed = createDailyReminder({ delayTicks: 10 });
  assert.equal(claimed.check('q', 0, { hasIsland: true, dailyAvailable: false }).announce, false);
  assert.equal(claimed.check('q', 50, { hasIsland: true, dailyAvailable: false }).announce, false);
});

test('a new session reminds again', () => {
  const reminder = createDailyReminder({ delayTicks: 10 });
  reminder.check('p', 0, ready);
  assert.equal(reminder.check('p', 10, ready).announce, true);
  reminder.forget('p');
  reminder.check('p', 100, ready);
  assert.equal(reminder.check('p', 110, ready).announce, true);
});
