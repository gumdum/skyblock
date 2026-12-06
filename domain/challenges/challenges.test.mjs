import test from 'node:test';
import assert from 'node:assert/strict';

import { CHALLENGES, TIERS, ChallengeKind, RANK_LEVELS, challengesIn, itemIdsToCount, blockIdsToCount } from './challenge-catalog.js';
import {
  emptyChallengeRecord, normalizeChallengeRecord, forRun, completeChallenge, isTierOpen, progressOf, takeStarterKit, STARTER_KIT,
  rankUp, rankStatus, titleOf,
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

const idsIn = tierId => challengesIn(tierId).map(entry => entry.id);

test('a tier opens when the one before it is ranked up, and build challenges need your own island', () => {
  let record = emptyChallengeRecord('p');
  assert.equal(isTierOpen(record, 'sprout'), true);
  assert.equal(isTierOpen(record, 'settler'), false);
  assert.throws(() => completeChallenge(record, 'iron', items({ 'minecraft:iron_ingot': 8 })), /Rank up Sprout to open Settler/);
  record = normalizeChallengeRecord({ ...record, completed: idsIn('sprout') });
  assert.equal(isTierOpen(record, 'settler'), false, 'finishing Sprout is not enough without the rank');
  record = rankUp(record, 'sprout', 10).record;
  assert.equal(isTierOpen(record, 'settler'), true);
  record = normalizeChallengeRecord({ ...record, completed: [...record.completed, ...idsIn('settler')] });
  record = rankUp(record, 'settler', 20).record;
  const farm = { items: {}, blocks: { 'minecraft:farmland': 16 }, onOwnIsland: false };
  assert.throws(() => completeChallenge(record, 'farmland', farm), /your own islands/);
  assert.throws(() => completeChallenge(record, 'farmland', { ...farm, onOwnIsland: true, blocks: { 'minecraft:farmland': 3 } }), /within 8 blocks of you \(you have 3\/16\)/);
  const done = completeChallenge(record, 'farmland', { ...farm, onOwnIsland: true }).record.completed;
  assert.equal(done[done.length - 1], 'farmland');
});

test('Rank Up needs the whole tier and enough levels, costs 10/20/30/40, and earns the title', () => {
  assert.deepEqual({ ...RANK_LEVELS }, { sprout: 10, settler: 20, builder: 30, master: 40 });
  let record = normalizeChallengeRecord({ playerId: 'p', completed: idsIn('sprout').slice(0, 7) });
  assert.equal(titleOf(record), null);
  assert.throws(() => rankUp(record, 'sprout', 50), /Finish every Sprout challenge first \(7\/8\)/);
  assert.deepEqual(rankStatus(record, 'sprout', 50), { ranked: false, finished: false, done: 7, total: 8, cost: 10, affordable: true, ready: false });
  record = normalizeChallengeRecord({ ...record, completed: idsIn('sprout') });
  assert.equal(rankStatus(record, 'sprout', 3).ready, true);
  assert.equal(rankStatus(record, 'sprout', 3).affordable, false);
  assert.throws(() => rankUp(record, 'sprout', 3), /costs 10 levels\. You need 7 more levels/);
  assert.throws(() => rankUp(record, 'sprout', 9), /You need 1 more level\./);
  assert.throws(() => rankUp(record, 'settler', 99), /Rank up Sprout first/);
  const ranked = rankUp(record, 'sprout', 10);
  assert.equal(ranked.cost, 10);
  assert.deepEqual([...ranked.record.ranks], ['sprout']);
  assert.equal(titleOf(ranked.record).name, 'Sprout');
  assert.throws(() => rankUp(ranked.record, 'sprout', 99), /already ranked up Sprout/);
  let all = normalizeChallengeRecord({ playerId: 'p', completed: CHALLENGES.map(entry => entry.id) });
  const costs = [];
  for (const tier of TIERS) {
    const result = rankUp(all, tier.id, 1000);
    costs.push(result.cost);
    all = result.record;
  }
  assert.deepEqual(costs, [10, 20, 30, 40]);
  assert.equal(titleOf(all).name, 'Master');
  assert.deepEqual([...normalizeChallengeRecord({ playerId: 'p', ranks: ['master', 'made_up', 'sprout', 'sprout'] }).ranks], ['sprout', 'master'], 'ranks are kept in tier order, known tiers only');
  assert.throws(() => rankUp(all, 'nope', 99), /does not exist/);
});

test('a new run resets the ranks with the challenges', () => {
  const start = forRun(emptyChallengeRecord('p'), { run: 1, slot: 4 }).record;
  const ranked = rankUp(normalizeChallengeRecord({ ...start, completed: idsIn('sprout') }), 'sprout', 10).record;
  assert.deepEqual([...forRun(ranked, { run: 1, slot: 4 }).record.ranks], ['sprout']);
  assert.deepEqual([...forRun(ranked, { run: 2, slot: 9 }).record.ranks], []);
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
