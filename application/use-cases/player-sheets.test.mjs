import test from 'node:test';
import assert from 'node:assert/strict';

import { createSheetPublisher } from './player-sheets/sheet-publisher.js';
import { createMainSheets } from './player-sheets/main-sheets.js';
import { normalizeProfile, startRun } from '../../domain/players/player-profile.js';
import { createIslandProtection } from './island-protection/island-protection.js';

function profileStore(profiles) {
  const map = new Map(profiles.map(profile => [profile.playerId, profile]));
  return { get: id => map.get(id) ?? null, save: profile => map.set(profile.playerId, profile), ids: () => [...map.keys()] };
}

const recorder = () => {
  const reports = [];
  return { reports, report: event => reports.push(event) };
};

test('a publisher reports a part for a player, and nothing for a player it knows nothing about', () => {
  const reporter = recorder();
  const publisher = createSheetPublisher({ reporter }, {
    part: 'challenges',
    sheetOf: playerId => (playerId === '-1' ? { daily_streak: 2 } : null),
    knownIds: () => ['-1', '-1', 2],
  });
  assert.equal(publisher.report('-1'), true);
  assert.equal(publisher.report('-5'), false);
  assert.deepEqual(reporter.reports, [{ event: 'sheet', part: 'challenges', id: '-1', daily_streak: 2 }]);
  assert.deepEqual(publisher.knownIds(), ['-1', '2']);
});

test('main\'s sheets: every profile but the build tests, last seen, and a best Hardcore run by name', () => {
  const pat = startRun(normalizeProfile({ playerId: '-1', name: 'Pat', runs: 0 }), { slot: 3, mode: 'hardcore', day: 1 });
  const profiles = profileStore([pat, normalizeProfile({ playerId: 'operator-test-5', name: 'Build Test', runs: 1 })]);
  const reporter = recorder();
  const sheets = createMainSheets({ profiles, reporter, time: { now: () => 1_800_000_000_000 } });
  assert.deepEqual(sheets.knownIds(), ['-1']);
  assert.equal(sheets.report('operator-test-5'), false);
  sheets.seen('-1');
  assert.equal(profiles.get('-1').lastSeenAt, 1_800_000_000_000);
  assert.equal(sheets.setBestHardcore({ name: ' pat ', days: 42 }).bestHardcoreDays, 42);
  assert.throws(() => sheets.setBestHardcore({ name: 'Nobody', days: 1 }), /No single player/);
  sheets.report('-1');
  assert.deepEqual([reporter.reports[0].part, reporter.reports[0].name, reporter.reports[0].best_hardcore_days, reporter.reports[0].last_seen_at],
    ['main', 'Pat', 42, 1_800_000_000_000]);
});

test('protection says who a team change moves', () => {
  const moved = [];
  const store = () => { const map = new Map(); return { get: key => map.get(key) ?? null, save: value => map.set(value.ownerId ?? value.slot, value), all: () => [...map.values()] }; };
  const protection = createIslandProtection({
    claims: store(), rosters: store(), companionBus: { publish() {} },
    teamChanged: (before, after) => moved.push([before?.members.length ?? null, after.members.length]),
  });
  protection.invite({ actorId: '-1', ownerId: '-1', playerId: '-2', name: 'Sam', role: 'member', now: 0 });
  protection.accept({ playerId: '-2', ownerId: '-1', now: 1 });
  protection.remove({ actorId: '-1', ownerId: '-1', playerId: '-2' });
  assert.deepEqual(moved, [[null, 1], [1, 0]]);
});
