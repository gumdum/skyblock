import test from 'node:test';
import assert from 'node:assert/strict';

import { canChangeMode, changeMode, deathOutcome, DeathOutcome, PlayMode } from './play-mode.js';
import { applyDeath, daysSince, newProfile, normalizeProfile, ProfileState, startRun, upgradeMode, withMilestone, withSettings } from './player-profile.js';
import { DEFAULT_SETTINGS, normalizeSettings } from './player-settings.js';
import { earnedMilestones, ALL_ISLANDS_MILESTONE, visitMilestoneId, milestoneTitle, islandAt } from './milestones.js';
import { BIOME_THEMES } from '../islands/biome-themes.js';
import { layoutArchipelago } from '../islands/archipelago-layout.js';

test('modes only go up', () => {
  assert.equal(canChangeMode(PlayMode.SURVIVAL, PlayMode.HARDCORE), true);
  assert.equal(canChangeMode(PlayMode.HARDCORE, PlayMode.SURVIVAL), false);
  assert.equal(canChangeMode(PlayMode.SURVIVAL, PlayMode.SURVIVAL), false);
  assert.throws(() => changeMode(PlayMode.HARDCORE, PlayMode.SURVIVAL), { code: 'mode_downgrade_forbidden' });
  assert.throws(() => changeMode(PlayMode.SURVIVAL, PlayMode.SURVIVAL), { code: 'mode_unchanged' });
  assert.throws(() => changeMode(PlayMode.SURVIVAL, 'creative'), { code: 'unknown_mode' });
  assert.equal(deathOutcome(PlayMode.SURVIVAL), DeathOutcome.RESPAWN_HOME);
  assert.equal(deathOutcome(PlayMode.HARDCORE), DeathOutcome.RETIRE_AND_RESTART);
});

test('a run starts, upgrades to hardcore, and ends on a hardcore death', () => {
  let profile = newProfile({ playerId: '-123', name: 'Steve' });
  assert.equal(profile.state, ProfileState.NEEDS_START);
  profile = startRun(profile, { slot: 3, mode: PlayMode.SURVIVAL, day: 10 });
  assert.equal(profile.state, ProfileState.ACTIVE);
  assert.equal(profile.runs, 1);
  assert.throws(() => startRun(profile, { slot: 4, mode: PlayMode.SURVIVAL, day: 11 }), { code: 'run_already_active' });

  const survivalDeath = applyDeath(profile);
  assert.equal(survivalDeath.outcome, DeathOutcome.RESPAWN_HOME);
  assert.equal(survivalDeath.profile.slot, 3);

  profile = upgradeMode(profile, PlayMode.HARDCORE, 15);
  assert.equal(profile.mode, PlayMode.HARDCORE);
  assert.equal(profile.hardcoreSinceDay, 15);
  assert.throws(() => upgradeMode(profile, PlayMode.SURVIVAL, 16), { code: 'mode_downgrade_forbidden' });

  const hardcoreDeath = applyDeath(profile);
  assert.equal(hardcoreDeath.outcome, DeathOutcome.RETIRE_AND_RESTART);
  assert.equal(hardcoreDeath.retiredSlot, 3);
  assert.equal(hardcoreDeath.profile.state, ProfileState.NEEDS_START);
  assert.equal(hardcoreDeath.profile.slot, null);
  assert.equal(hardcoreDeath.profile.hardcoreDeaths, 1);

  const second = startRun(hardcoreDeath.profile, { slot: 4, mode: PlayMode.SURVIVAL, day: 20 });
  assert.equal(second.runs, 2);
  assert.equal(second.mode, PlayMode.SURVIVAL);
  assert.deepEqual(second.milestones, []);
});

test('a player starting in hardcore has a hardcore streak from day one', () => {
  const profile = startRun(newProfile({ playerId: 'p' }), { slot: 1, mode: PlayMode.HARDCORE, day: 7 });
  assert.equal(profile.hardcoreSinceDay, 7);
  assert.equal(daysSince(profile.hardcoreSinceDay, 7.9), 1);
  assert.equal(daysSince(profile.hardcoreSinceDay, 13.2), 7);
});

test('settings normalise and keep unrelated fields', () => {
  assert.deepEqual(normalizeSettings(undefined), DEFAULT_SETTINGS);
  const settings = normalizeSettings({ showCoordinates: false, style: 'bogus', updateSpeed: 'smooth' });
  assert.equal(settings.showCoordinates, false);
  assert.equal(settings.style, DEFAULT_SETTINGS.style);
  assert.equal(settings.updateSpeed, 'smooth');
  const profile = withSettings(newProfile({ playerId: 'p' }), { showDimension: true });
  assert.equal(profile.settings.showDimension, true);
  assert.equal(profile.settings.showCoordinates, true);
});

test('profiles reject junk and survive round trips through JSON', () => {
  assert.throws(() => normalizeProfile({}), { code: 'missing_player_id' });
  const profile = startRun(newProfile({ playerId: 'x', name: 'Alex' }), { slot: 9, mode: PlayMode.SURVIVAL, day: 1 });
  assert.deepEqual(normalizeProfile(JSON.parse(JSON.stringify(profile))), profile);
});

test('milestones: island visits, all islands, items, hardcore streaks, no repeats', () => {
  const visited = BIOME_THEMES.slice(0, -1).map(theme => visitMilestoneId(theme.id));
  const last = BIOME_THEMES[BIOME_THEMES.length - 1].id;
  const earned = earnedMilestones({ held: visited, standingOnThemeId: last, itemIds: ['minecraft:iron_ingot'], hardcoreDays: 31 });
  assert.deepEqual(earned, [visitMilestoneId(last), ALL_ISLANDS_MILESTONE, 'item:iron_ingot', 'hardcore:7', 'hardcore:30']);
  assert.deepEqual(earnedMilestones({ held: [...visited, ...earned], standingOnThemeId: last, itemIds: ['minecraft:iron_ingot'], hardcoreDays: 31 }), []);
  assert.match(milestoneTitle('visit:badlands'), /Badlands/);
  const { profile, isNew } = withMilestone(newProfile({ playerId: 'p' }), 'item:diamond');
  assert.equal(isNew, true);
  assert.equal(withMilestone(profile, 'item:diamond').isNew, false);
});

test('islandAt finds the biome island under a position and ignores home', () => {
  const centre = { x: 1024, y: 64, z: 0 };
  const islands = layoutArchipelago(5);
  const target = islands[3];
  const position = { x: centre.x + target.offset.dx, y: centre.y + target.offset.dy + 2, z: centre.z + target.offset.dz };
  assert.equal(islandAt(position, centre, islands)?.id, target.id);
  assert.equal(islandAt({ x: centre.x, y: 65, z: centre.z }, centre, islands), null);
  assert.equal(islandAt({ ...position, y: position.y + 40 }, centre, islands), null);
});

test('a run counts the days it was played, and Hardcore the days since it began', async () => {
  const { newProfile, startRun, upgradeMode, withPlayed, playedBetween, islandDayOf, hardcoreDaysOf, normalizeProfile, MAX_PLAY_STEP_DAYS } = await import('./player-profile.js');
  let profile = startRun(newProfile({ playerId: 'p', name: 'Pat' }), { slot: 1, mode: 'survival', day: 40 });
  assert.equal(islandDayOf(profile), 1, 'day 1 however old the world is');
  assert.equal(hardcoreDaysOf(profile), null);
  profile = withPlayed(profile, 2.5);
  assert.equal(islandDayOf(profile), 3);
  profile = upgradeMode(profile, 'hardcore', 99);
  assert.equal(hardcoreDaysOf(profile), 1);
  profile = withPlayed(profile, 1.2);
  assert.equal(hardcoreDaysOf(profile), 2);
  assert.equal(islandDayOf(profile), 4);
  assert.equal(playedBetween(1, 1.4).toFixed(2), '0.40');
  assert.equal(playedBetween(1, 30), MAX_PLAY_STEP_DAYS);
  assert.equal(playedBetween(5, 4), 0);
  assert.equal(playedBetween(undefined, 4), 0);
  // A run saved before days counted play starts from day 1 until an operator sets its estimate.
  const old = normalizeProfile({ playerId: 'q', state: 'active', slot: 3, mode: 'hardcore', runStartedDay: 2, hardcoreSinceDay: 2 });
  assert.equal(islandDayOf(old), 1);
  assert.equal(hardcoreDaysOf(old), 1);
  assert.equal(islandDayOf(normalizeProfile({ playerId: 'r' })), null);
});
