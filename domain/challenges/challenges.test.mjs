import test from 'node:test';
import assert from 'node:assert/strict';

import { CHALLENGES, TIERS, ChallengeKind, UNLOCK_AFTER, challengesIn, itemIdsToCount, blockIdsToCount } from './challenge-catalog.js';
import {
  emptyChallengeRecord, normalizeChallengeRecord, forRun, completeChallenge, isTierOpen, progressOf, takeStarterKit, STARTER_KIT,
} from './challenge-record.js';
import { dailyStatus, claimDaily, dayNumberAt, rewardsForStreak, DAILY_REWARDS } from './daily-reward.js';

const items = counts => ({ items: counts, blocks: null, onOwnIsland: false });

test('the catalog has 31 challenges in four tiers, each with a reward and unique id', () => {
  assert.equal(CHALLENGES.length, 31);
  assert.deepEqual(TIERS.map(tier => challengesIn(tier.id).length), [8, 8, 8, 7]);
  assert.equal(new Set(CHALLENGES.map(entry => entry.id)).size, CHALLENGES.length);
  for (const entry of CHALLENGES) {
    assert.ok(entry.rewards.length && entry.rewards.every(reward => reward.count > 0), entry.id);
    assert.ok(entry.requirement.ids.every(id => id.startsWith('minecraft:')), entry.id);
  }
  assert.ok(challengesIn('builder').every(entry => entry.kind === ChallengeKind.BUILD));
  assert.ok(itemIdsToCount().includes('minecraft:cherry_log'));
  assert.ok(blockIdsToCount().includes('minecraft:farmland') && !blockIdsToCount().includes('minecraft:cobblestone'));
});

test('collect challenges count every matching item and keep what was not met', () => {
  const timber = CHALLENGES.find(entry => entry.id === 'timber');
  assert.deepEqual(progressOf(timber, items({ 'minecraft:oak_log': 10, 'minecraft:birch_log': 6 })), { have: 16, need: 16, met: true });
  const record = emptyChallengeRecord('p');
  assert.throws(() => completeChallenge(record, 'timber', items({ 'minecraft:oak_log': 15 })), /15\/16/);
  const { record: done, rewards } = completeChallenge(record, 'timber', items({ 'minecraft:oak_log': 16 }));
  assert.deepEqual(done.completed, ['timber']);
  assert.deepEqual(rewards.map(reward => ({ ...reward })), [{ item: 'minecraft:bone_meal', count: 8 }]);
  assert.throws(() => completeChallenge(done, 'timber', items({ 'minecraft:oak_log': 64 })), /already finished/);
  assert.throws(() => completeChallenge(done, 'nope', items({})), /does not exist/);
});

test('a tier opens after five of the tier before it, and build challenges need your own island', () => {
  let record = emptyChallengeRecord('p');
  assert.equal(isTierOpen(record, 'sprout'), true);
  assert.equal(isTierOpen(record, 'settler'), false);
  assert.throws(() => completeChallenge(record, 'iron', items({ 'minecraft:iron_ingot': 8 })), /Finish 5 Sprout/);
  record = normalizeChallengeRecord({ ...record, completed: challengesIn('sprout').slice(0, UNLOCK_AFTER).map(entry => entry.id) });
  assert.equal(isTierOpen(record, 'settler'), true);
  record = normalizeChallengeRecord({ ...record, completed: [...record.completed, ...challengesIn('settler').slice(0, UNLOCK_AFTER).map(entry => entry.id)] });
  const farm = { items: {}, blocks: { 'minecraft:farmland': 16 }, onOwnIsland: false };
  assert.throws(() => completeChallenge(record, 'farmland', farm), /your own islands/);
  assert.throws(() => completeChallenge(record, 'farmland', { ...farm, onOwnIsland: true, blocks: { 'minecraft:farmland': 3 } }), /placed near you \(you have 3\/16\)/);
  assert.equal(completeChallenge(record, 'farmland', { ...farm, onOwnIsland: true }).record.completed.at(-1), 'farmland');
});

test('a new run starts the challenges over but keeps the streak and the kit record', () => {
  const start = forRun(emptyChallengeRecord('p'), { run: 1, slot: 4 }).record;
  const played = normalizeChallengeRecord({ ...start, completed: ['timber'], kitGiven: true, daily: { lastDay: 100, streak: 3 } });
  assert.equal(forRun(played, { run: 1, slot: 4 }).record, played, 'nothing changed, same record');
  const next = forRun(played, { run: 2, slot: 9 });
  assert.equal(next.restarted, true);
  assert.deepEqual(next.record.completed, []);
  assert.equal(next.record.kitRun, 1, 'kitGiven from 0.1.0 reads as the kit for run 1');
  assert.equal(next.record.daily.streak, 3);
  // Before main shared run numbers, a new archipelago meant a new run.
  const legacy = normalizeChallengeRecord({ playerId: 'p', slot: 4, completed: ['timber'] });
  assert.deepEqual(forRun(legacy, { run: null, slot: 4 }).record.completed, ['timber']);
  assert.deepEqual(forRun(legacy, { run: null, slot: 7 }).record.completed, []);
});

test('the starter kit comes once per run, including every fresh start', () => {
  const record = emptyChallengeRecord('p');
  const first = takeStarterKit(record, { run: 1 });
  assert.deepEqual(first.items, STARTER_KIT);
  assert.equal(first.record.kitRun, 1);
  assert.equal(takeStarterKit(first.record, { run: 1 }), null, 'never twice in one run');
  const second = takeStarterKit(first.record, { run: 2 });
  assert.deepEqual(second.items, STARTER_KIT, 'a fresh run after a Hardcore death gets a kit');
  assert.equal(takeStarterKit(second.record, { run: 2 }), null);
  assert.equal(takeStarterKit(second.record, { run: 1 }), null, 'an older run number never pays again');
  assert.equal(takeStarterKit(record, { run: null }), null, 'no kit without a known run');
  assert.deepEqual(takeStarterKit(record, { run: 3 }).items, STARTER_KIT, 'a player past run 1 who never had one gets it now');
  assert.equal(takeStarterKit(normalizeChallengeRecord({ playerId: 'p', kitGiven: true }), { run: 1 }), null, '0.1.0 records keep their first kit');
});

test('the daily reward grows with a streak, caps at day 7, and a missed day starts over', () => {
  let record = emptyChallengeRecord('p');
  assert.deepEqual(dailyStatus(record, 500), { available: true, streak: 0, nextStreak: 1, rewards: DAILY_REWARDS[0] });
  for (let day = 500; day < 509; day += 1) {
    const claimed = claimDaily(record, day);
    assert.equal(claimed.streak, day - 499);
    record = claimed.record;
  }
  assert.equal(record.daily.streak, 9);
  assert.equal(rewardsForStreak(9), DAILY_REWARDS[6]);
  assert.throws(() => claimDaily(record, 508), /already claimed/);
  assert.equal(dailyStatus(record, 508).available, false);
  assert.equal(claimDaily(record, 510).streak, 1, 'missing a day resets the streak');
});

test('days turn over at 05:00 UTC', () => {
  const day = dayNumberAt(Date.UTC(2026, 11, 4, 4, 59));
  assert.equal(dayNumberAt(Date.UTC(2026, 11, 4, 5, 0)), day + 1);
  assert.equal(dayNumberAt(Date.UTC(2026, 11, 5, 4, 59)), day + 1);
});
