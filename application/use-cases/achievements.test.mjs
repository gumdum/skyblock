import test from 'node:test';
import assert from 'node:assert/strict';

import { createAchievements } from './achievements/achievements.js';
import { slotCenter } from '../../domain/island-grid/archipelago-slots.js';

const M = id => `minecraft:${id}`;
const OVERWORLD = M('overworld');
const memory = keyOf => {
  const map = new Map();
  return { get: key => map.get(key) ?? null, save: value => map.set(keyOf(value), value), all: () => [...map.values()] };
};
const onSlot = slot => ({ ...slotCenter(slot), y: 64 });

function setup() {
  const state = { online: new Set(['pat', 'sam']), given: [], told: [], reports: [], now: 1000 };
  const records = memory(record => record.playerId);
  const achievements = createAchievements({
    achievementRecords: records,
    playerFacts: memory(fact => fact.playerId),
    claims: memory(fact => fact.slot),
    rosters: memory(fact => fact.ownerId),
    milestoneFacts: memory(fact => fact.playerId),
    time: { now: () => state.now },
    experience: {
      give(playerId, points) {
        if (!state.online.has(playerId)) {
          return false;
        }
        state.given.push({ playerId, points });
        return true;
      },
    },
    announcements: { earned: (playerId, earned) => state.told.push(...earned.map(entry => `${playerId}:${entry.id}`)) },
    reporter: { report: event => state.reports.push(event) },
  });
  achievements.recordIsland({ slot: 4, ownerId: 'pat', ownerName: 'Pat', retired: false });
  achievements.recordIsland({ slot: 9, ownerId: 'old', ownerName: 'Old', retired: true });
  achievements.recordPlayer({ playerId: 'pat', name: 'Pat', active: true, mode: 'hardcore', slot: 4, run: 1 });
  achievements.recordPlayer({ playerId: 'sam', name: 'Sam', active: true, mode: 'survival', slot: 5, run: 1 });
  return { achievements, state, records };
}

const earnedIds = (records, playerId) => Object.keys(records.get(playerId)?.earned ?? {});

test('the first visit earns Taking Inventory once and pays its 10 XP', () => {
  const { achievements, state, records } = setup();
  achievements.visit('pat');
  achievements.visit('pat');
  assert.deepEqual(earnedIds(records, 'pat'), ['taking_inventory']);
  assert.deepEqual(state.given, [{ playerId: 'pat', points: 10 }]);
  assert.equal(records.get('pat').xpPaid, 10);
});

test('"your islands" means the owner and their team, and only on a live archipelago', () => {
  const { achievements, records } = setup();
  achievements.itemDropped({ itemId: M('cherry_sapling'), position: onSlot(4), dimensionId: OVERWORLD });
  assert.ok(earnedIds(records, 'pat').includes('something_to_grow_on'));
  assert.ok(!earnedIds(records, 'sam').includes('something_to_grow_on'), 'Sam is not on the team yet');

  achievements.recordTeam({ ownerId: 'pat', ownerName: 'Pat', members: [{ playerId: 'sam', name: 'Sam', role: 'member' }] });
  assert.ok(earnedIds(records, 'sam').includes('better_together') && earnedIds(records, 'pat').includes('better_together'));
  achievements.itemDropped({ itemId: M('oak_sapling'), position: onSlot(4), dimensionId: OVERWORLD });
  assert.ok(earnedIds(records, 'sam').includes('something_to_grow_on'), 'a team member counts too');

  achievements.record('sam', { kind: 'place', block: M('oak_sapling'), position: onSlot(9), dimensionId: OVERWORLD });
  assert.ok(!earnedIds(records, 'sam').includes('second_tree'), 'a retired archipelago is nobody\'s islands');
  achievements.record('sam', { kind: 'place', block: M('oak_sapling'), position: onSlot(4), dimensionId: M('nether') });
  assert.ok(!earnedIds(records, 'sam').includes('second_tree'), 'no islands in the Nether');
  achievements.record('sam', { kind: 'place', block: M('oak_sapling'), position: onSlot(4), dimensionId: OVERWORLD });
  assert.ok(earnedIds(records, 'sam').includes('second_tree'));
});

test('a baby counts for the nearest player only; an iron golem for everyone near', () => {
  const { achievements, records } = setup();
  achievements.mobAppeared({ type: M('cow'), cause: 'Born', position: onSlot(4), dimensionId: OVERWORLD, nearby: () => ['pat', 'sam'] });
  assert.ok(earnedIds(records, 'pat').includes('barnyard') && earnedIds(records, 'pat').includes('repopulation'));
  assert.equal(records.get('sam'), null);
  achievements.mobAppeared({ type: M('zombie'), cause: 'Spawned', position: onSlot(4), dimensionId: OVERWORLD, nearby: () => ['pat', 'sam'] });
  assert.equal(records.get('sam'), null, 'a spawned zombie is nobody\'s making');
  achievements.mobAppeared({ type: M('iron_golem'), cause: 'Spawned', position: onSlot(4), dimensionId: OVERWORLD, nearby: () => ['pat', 'sam'] });
  assert.deepEqual(earnedIds(records, 'sam'), ['body_guard']);
  achievements.mobAppeared({ type: M('cow'), cause: 'Born', position: onSlot(4), dimensionId: OVERWORLD, nearby: () => [] });
});

test('XP earned offline waits, and is paid on the next visit', () => {
  const { achievements, state, records } = setup();
  state.online.delete('pat');
  achievements.recordGenerator({ playerId: 'pat', run: 1, event: 'ore', tier: 1 });
  assert.equal(records.get('pat').xpOwed, 20);
  assert.deepEqual(state.given, []);
  state.online.add('pat');
  achievements.visit('pat');
  assert.deepEqual(state.given, [{ playerId: 'pat', points: 30 }], 'the two generator ones and Taking Inventory');
  assert.equal(records.get('pat').xpOwed, 0);
});

test('facts: challenges with the mode for Iron Will, milestones as islands, expeditions, and the run', () => {
  const { achievements, records } = setup();
  achievements.recordChallenges({ playerId: 'pat', run: 1, completed: ['timber'], ranks: ['sprout', 'settler', 'builder', 'master'] });
  assert.ok(earnedIds(records, 'pat').includes('iron_will'), 'Pat plays Hardcore');
  achievements.recordChallenges({ playerId: 'sam', run: 1, completed: [], ranks: ['master'] });
  assert.ok(!earnedIds(records, 'sam').includes('iron_will') && earnedIds(records, 'sam').includes('master'));

  const islands = count => Array.from({ length: count }, (_, index) => `visit:island_${index}`);
  achievements.recordMilestones({ playerId: 'sam', run: 1, milestones: [...islands(16), 'visit:all', 'item:diamond'] });
  assert.ok(!earnedIds(records, 'sam').includes('adventuring_time'));
  achievements.recordMilestones({ playerId: 'sam', run: 1, milestones: islands(17) });
  assert.ok(earnedIds(records, 'sam').includes('adventuring_time'));

  achievements.recordExpedition({ playerId: 'sam', event: 'treasure', expeditionId: 'shipwreck' });
  assert.ok(earnedIds(records, 'sam').includes('me_gold'));
  achievements.recordPlayer({ playerId: 'sam', name: 'Sam', active: true, mode: 'survival', slot: 6, run: 2 });
  assert.deepEqual(earnedIds(records, 'sam'), ['clean_slate'], 'a new run is a blank slate');
});

test('achievements reset only when a new run starts: a Survival death or the lobby keeps them', () => {
  const { achievements, records, state } = setup();
  achievements.visit('sam');
  achievements.record('sam', { kind: 'kill', type: M('zombie'), monster: true });
  const firstRun = earnedIds(records, 'sam');
  assert.deepEqual(firstRun, ['taking_inventory', 'monster_hunter']);
  assert.equal(records.get('sam').run, 1);
  // A Survival death sends the same player fact again: nothing changes.
  achievements.recordPlayer({ playerId: 'sam', name: 'Sam', active: true, mode: 'survival', slot: 5, run: 1 });
  assert.deepEqual(earnedIds(records, 'sam'), firstRun);
  // Start Over: no islands while choosing a mode (no run), the old run's achievements still show.
  achievements.recordPlayer({ playerId: 'sam', name: 'Sam', active: false, mode: null, slot: null, run: null });
  assert.equal(achievements.overview('sam').earned, 2);
  // The new run begins: a blank slate, XP paid again for what is earned again.
  achievements.recordPlayer({ playerId: 'sam', name: 'Sam', active: true, mode: 'survival', slot: 7, run: 2 });
  assert.deepEqual(earnedIds(records, 'sam'), ['clean_slate']);
  state.given.length = 0;
  achievements.visit('sam');
  achievements.record('sam', { kind: 'kill', type: M('zombie'), monster: true });
  assert.deepEqual(earnedIds(records, 'sam'), ['clean_slate', 'taking_inventory', 'monster_hunter']);
  assert.deepEqual(state.given.map(entry => entry.points), [10, 10]);
  const view = achievements.overview('sam');
  assert.equal(view.earned, 3);
  assert.equal(view.xpPaid, 30, 'XP from achievements this run');
});

test('the page shows a blank slate as soon as the new run starts, before anything is earned', () => {
  const { achievements, records } = setup();
  achievements.visit('pat');
  assert.equal(achievements.overview('pat').earned, 1);
  achievements.recordPlayer({ playerId: 'pat', name: 'Pat', active: true, mode: 'hardcore', slot: 8, run: 2 });
  assert.deepEqual(earnedIds(records, 'pat'), ['clean_slate']);
  assert.equal(achievements.overview('pat').earned, 1);
});

test('every award is reported, and the announcement names each one', () => {
  const { achievements, state } = setup();
  achievements.record('pat', { kind: 'kill', type: M('elder_guardian'), monster: true });
  assert.deepEqual(state.told, ['pat:monster_hunter', 'pat:the_deep_end']);
  assert.deepEqual(state.reports.map(event => `${event.name}:${event.id}:${event.medal}`), ['Pat:monster_hunter:bronze', 'Pat:the_deep_end:gold']);
  assert.equal(state.reports[1].title, 'The Deep End');
});

test('the page view: groups with counts, Gold medals, XP, and this run\'s milestones', () => {
  const { achievements, state } = setup();
  achievements.visit('pat');
  achievements.recordMilestones({ playerId: 'pat', run: 1, milestones: ['item:diamond'] });
  state.online.delete('pat');
  achievements.record('pat', { kind: 'kill', type: M('wither') });
  const view = achievements.overview('pat');
  assert.deepEqual(view.groups.map(group => `${group.name} ${group.earned}/${group.total}`), ['Skyblock 0/34', 'Minecraft 2/72']);
  assert.equal(view.earned, 2);
  assert.equal(view.total, 106);
  assert.equal(view.golds, 1);
  assert.deepEqual([view.xpPaid, view.xpOwed], [10, 50]);
  assert.deepEqual(view.milestones.map(entry => entry.title), ['Found a diamond in the sky']);
  const fresh = achievements.overview('nobody');
  assert.equal(fresh.earned, 0);
});
