import test from 'node:test';
import assert from 'node:assert/strict';

import { mainSheet, isHidden, MILESTONES_TOTAL, ISLANDS_TOTAL } from './main-sheet.js';
import { challengesSheet, rankOf } from './challenges-sheet.js';
import { achievementsSheet, expeditionsCleared } from './achievements-sheet.js';
import { generatorSheet } from './generator-sheet.js';
import { teamSheet, playersOnTeams } from './team-sheet.js';
import { gearItem, gearOf, itemName, enchantmentName, GEAR_SLOTS } from './gear.js';
import { sheetReport, SheetPart } from './sheet.js';
import {
  normalizeProfile, startRun, upgradeMode, withPlayed, applyDeath, startOver, withMilestone, withSettings,
  withBestHardcoreDays, bestHardcoreDaysOf, runDaysOf,
} from '../players/player-profile.js';
import { normalizeChallengeRecord } from '../challenges/challenge-record.js';
import { normalizeAchievementRecord } from '../achievements/achievement-record.js';
import { normalizeGeneratorRecord } from '../generators/generator-record.js';
import { normalizeRoster } from '../protection/team-roster.js';
import { ACHIEVEMENTS } from '../achievements/achievement-catalog.js';
import { EXPEDITIONS } from '../expeditions/expedition-catalog.js';

const fresh = (mode = 'survival', name = 'Pat') => startRun(normalizeProfile({ playerId: '-1', name, runs: 0 }), { slot: 3, mode, day: 10 });

test('main\'s part counts days, runs, milestones and islands the way the game does', () => {
  let profile = withPlayed(fresh(), 4.5);
  profile = withMilestone(withMilestone(withMilestone(profile, 'visit:desert').profile, 'visit:all').profile, 'item:diamond').profile;
  const sheet = mainSheet(profile, { xpLevel: 14, gear: gearOf({}) });
  assert.equal(sheet.mode, 'survival');
  assert.equal(sheet.played_days, 5, 'island day 5');
  assert.equal(sheet.runs, 1);
  assert.deepEqual(sheet.milestones, { earned: 3, total: MILESTONES_TOTAL });
  assert.deepEqual(sheet.islands, { reached: 1, total: ISLANDS_TOTAL }, 'every-island is a milestone, not an island');
  assert.equal(MILESTONES_TOTAL, 31);
  assert.equal(ISLANDS_TOTAL, 23);
  assert.equal(sheet.seen_now, true);
  assert.equal(sheet.xp_level, 14);
  assert.deepEqual(Object.keys(sheet.gear), GEAR_SLOTS);
  const offline = mainSheet(profile);
  assert.equal(offline.seen_now, false);
  assert.ok(!('gear' in offline) && !('xp_level' in offline), 'offline reports never claim gear or level');
});

test('a Hardcore run counts days survived, and the best run outlives the death', () => {
  let profile = withPlayed(fresh(), 3);
  profile = withPlayed(upgradeMode(profile, 'hardcore', 13), 8.2);
  assert.equal(runDaysOf(profile), 9, 'days survived since going Hardcore, not the island day');
  assert.equal(mainSheet(profile).best_hardcore_days, 9);
  const { profile: dead } = applyDeath(profile);
  const between = mainSheet(dead);
  assert.deepEqual([between.mode, between.active, between.played_days, between.best_hardcore_days, between.hardcore_deaths],
    ['hardcore', false, 9, 9, 1], 'between runs the sheet shows the run that just ended');
  const again = withPlayed(startRun(dead, { slot: 5, mode: 'hardcore', day: 40 }), 2);
  assert.deepEqual([mainSheet(again).played_days, mainSheet(again).best_hardcore_days, mainSheet(again).runs], [3, 9, 2]);
  const { profile: over } = startOver(withPlayed(again, 20), 1);
  assert.equal(bestHardcoreDaysOf(over), 23, 'a Start Over ends a Hardcore run too');
  assert.equal(mainSheet(over).start_overs, 1);
  assert.equal(bestHardcoreDaysOf(fresh()), 0, 'never Hardcore');
});

test('an operator can enter a best Hardcore run from before the game kept one', () => {
  const profile = withBestHardcoreDays(fresh(), 40);
  assert.equal(mainSheet(profile).best_hardcore_days, 40);
  assert.throws(() => withBestHardcoreDays(profile, -1), /whole number/);
  assert.equal(normalizeProfile({ playerId: '-1', bestHardcoreDays: 2.5 }).bestHardcoreDays, 0);
});

test('Show me on gumdum.com is on by default, and off sends only that the player is hidden', () => {
  const profile = withPlayed(fresh(), 2);
  assert.equal(isHidden(profile), false);
  const hidden = withSettings(profile, { showOnWebsite: false });
  assert.deepEqual(mainSheet(hidden, { xpLevel: 3, gear: gearOf({}) }), { name: 'Pat', hidden: true });
  assert.equal(mainSheet(normalizeProfile({ playerId: '-9', name: '' })), null);
});

test('the challenges part: rank, challenges done, and a streak that ends when a day is missed', () => {
  const record = normalizeChallengeRecord({ playerId: '-1', completed: ['dirt', 'nonsense'], ranks: ['sprout', 'settler'], daily: { lastDay: 99, streak: 6 } });
  assert.deepEqual(rankOf(record), { tier: 2, title: 'Settler' });
  assert.deepEqual(rankOf(normalizeChallengeRecord({ playerId: '-1' })), { tier: 0, title: null });
  assert.equal(challengesSheet(record, 100).daily_streak, 6, 'claimed yesterday: still going');
  assert.equal(challengesSheet(record, 99).daily_streak, 6, 'claimed today');
  assert.equal(challengesSheet(record, 102).daily_streak, 0, 'missed a day: over');
  assert.equal(challengesSheet(record, 100).challenges.total, 31);
});

test('the achievements part: the split, the latest five newest first, and expeditions cleared', () => {
  const now = 1_800_000_000_000;
  const earned = {};
  ACHIEVEMENTS.slice(0, 7).forEach((entry, index) => { earned[entry.id] = now + index; });
  earned[ACHIEVEMENTS.at(-1).id] = 0;   // earned before times were kept
  const sheet = achievementsSheet(normalizeAchievementRecord({ playerId: '-1', run: 1, earned }));
  const { achievements } = sheet;
  assert.equal(achievements.earned, 8);
  assert.equal(achievements.skyblock.earned + achievements.minecraft.earned, achievements.earned);
  assert.equal(achievements.total, ACHIEVEMENTS.length);
  assert.equal(achievements.latest.length, 5);
  assert.deepEqual(achievements.latest.map(entry => entry.earned_at), [now + 6, now + 5, now + 4, now + 3, now + 2]);
  assert.deepEqual(Object.keys(achievements.latest[0]), ['name', 'category', 'medal', 'earned_at']);
  assert.equal(sheet.expeditions.total, EXPEDITIONS.length);
  // An expedition is cleared once every achievement that belongs to it is earned this run.
  assert.equal(expeditionsCleared({ earned: { ahoy: now } }), 0, 'the Shipwreck needs Ahoy and Me Gold');
  assert.equal(expeditionsCleared({ earned: { ahoy: now, me_gold: now, echoes_of_the_deep: now } }), 2);
});

test('the generator part names the tier, and the first tier for players without a record', () => {
  assert.deepEqual(generatorSheet(normalizeGeneratorRecord({ playerId: '-1', tier: 3 })),
    { generator: { tier: 3, name: 'Gilded' }, base: { tier: 1, name: 'Pebble' } });
  assert.equal(generatorSheet(null), null);
});

test('the team part: your own team when anyone is on it, else the team you joined, else none', () => {
  const pats = normalizeRoster({ ownerId: '-1', ownerName: 'Pat', members: [{ playerId: '-2', name: 'Sam', role: 'co_owner' }] });
  const zoes = normalizeRoster({ ownerId: '-3', ownerName: 'Zoe', members: [{ playerId: '-2', name: 'Sam' }, { playerId: '-1', name: 'Pat' }] });
  const empty = normalizeRoster({ ownerId: '-2', ownerName: 'Sam', members: [] });
  const rosters = [zoes, pats, empty];
  assert.deepEqual(teamSheet(rosters, '-1'), { team: { owner_id: '-1', owner_name: 'Pat', role: 'owner', size: 2 } });
  assert.deepEqual(teamSheet(rosters, '-2'), { team: { owner_id: '-1', owner_name: 'Pat', role: 'co_owner', size: 2 } }, 'Pat comes before Zoe');
  assert.deepEqual(teamSheet(rosters, '-4'), { team: null });
  assert.deepEqual(playersOnTeams(pats, null, zoes).sort(), ['-1', '-2', '-3']);
});

test('gear: standard names, enchantments in order, durability, never a custom name', () => {
  assert.equal(itemName('minecraft:diamond_chestplate'), 'Diamond Chestplate');
  assert.equal(itemName('minecraft:totem_of_undying'), 'Totem of Undying');
  assert.equal(itemName('minecraft:turtle_helmet'), 'Turtle Shell');
  assert.equal(enchantmentName('minecraft:vanishing'), 'Curse of Vanishing');
  assert.equal(enchantmentName('bane_of_arthropods'), 'Bane of Arthropods');
  const item = gearItem({ typeId: 'minecraft:diamond_sword', amount: 1, nameTag: 'Excalibur', damage: 100, maxDurability: 1561,
    enchantments: [{ id: 'sharpness', level: 5 }, { id: 'looting', level: 0 }, { id: 'mending', level: 1 }] });
  assert.deepEqual(item, {
    id: 'minecraft:diamond_sword', name: 'Diamond Sword', count: 1,
    enchantments: [{ name: 'Sharpness', level: 5 }, { name: 'Mending', level: 1 }],
    durability: { remaining: 1461, max: 1561 },
  });
  assert.deepEqual(gearItem({ typeId: 'minecraft:torch', amount: 64 }).durability, null);
  assert.equal(gearItem({ typeId: 'minecraft:torch', amount: 900 }).count, 255);
  assert.equal(gearItem({ typeId: 'Not An Id' }), null);
  assert.equal(gearItem(null), null);
  const many = Array.from({ length: 20 }, () => ({ id: 'protection', level: 1 }));
  assert.equal(gearItem({ typeId: 'minecraft:iron_boots', amount: 1, enchantments: many }).enchantments.length, 16);
  assert.deepEqual(gearOf({ offhand: { typeId: 'minecraft:shield', amount: 1 } }).head, null);
});

test('a sheet report carries its part and the player id, or nothing', () => {
  assert.deepEqual(sheetReport(SheetPart.TEAM, '-1', { team: null }), { event: 'sheet', part: 'team', id: '-1', team: null });
  assert.equal(sheetReport(SheetPart.TEAM, '', { team: null }), null);
  assert.equal(sheetReport(SheetPart.TEAM, '-1', null), null);
});
