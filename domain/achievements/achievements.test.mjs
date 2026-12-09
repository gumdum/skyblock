import test from 'node:test';
import assert from 'node:assert/strict';

import { ACHIEVEMENTS, achievementsIn, findAchievement, totalXp, evidenceKindsInUse } from './achievement-catalog.js';
import { Evidence, MEDAL_XP, Medal, RuleType, advance, allOf, atLeast, everyIn, matches, min, on, oneSetOf } from './achievement-rules.js';
import {
  emptyAchievementRecord, forRun, normalizeAchievementRecord, recordEvidence, takeOwedXp, hasEarned, entryOf, earnedCount,
} from './achievement-record.js';
import { describeEvidence, isFullyGrown } from './evidence-facts.js';
import {
  MINECRAFT_ACHIEVEMENTS, MINECRAFT_LATER, MINECRAFT_LEFT_OUT, ADAPTED_FROM_MINECRAFT, MINECRAFT_TOTAL,
} from './minecraft-achievements.js';
import { EXPEDITION_ACHIEVEMENTS, SKYBLOCK_ACHIEVEMENTS } from './skyblock-achievements.js';
import { EXPEDITIONS } from '../expeditions/expedition-catalog.js';

const M = name => `minecraft:${name}`;
const NOW = 1_765_000_000_000;

// Feeds evidence in order; returns the final record and the ids earned along the way.
function feed(record, ...evidence) {
  const earned = [];
  let current = record;
  for (const piece of evidence) {
    const result = recordEvidence(current, piece, NOW);
    current = result.record;
    earned.push(...result.earned.map(entry => entry.id));
  }
  return { record: current, earned };
}
const fresh = () => emptyAchievementRecord('p');
const look = fields => ({ kind: Evidence.LOOK, items: [], armor: [], named: [], potions: [], effects: [], inLava: false, ...fields });

test('release 1 holds 34 Skyblock and 72 Minecraft achievements with unique ids, names, and known medals', () => {
  assert.equal(SKYBLOCK_ACHIEVEMENTS.length, 34);
  assert.equal(MINECRAFT_ACHIEVEMENTS.length, 72);
  assert.equal(ACHIEVEMENTS.length, 106);
  assert.equal(new Set(ACHIEVEMENTS.map(entry => entry.id)).size, 106);
  assert.equal(new Set(ACHIEVEMENTS.map(entry => entry.name)).size, 106);
  assert.deepEqual(achievementsIn('skyblock'), [...SKYBLOCK_ACHIEVEMENTS]);
  for (const entry of ACHIEVEMENTS) {
    assert.ok(Object.values(Medal).includes(entry.medal), entry.id);
    assert.ok(Object.values(Evidence).includes(entry.rule.kind), entry.id);
    assert.ok(entry.what.length > 0, entry.id);
  }
  assert.ok(evidenceKindsInUse().includes(Evidence.SAPLING_DROP));
});

test("Minecraft's list adds up to the Wiki's 130: release 1, later, left out, and adapted, with no name twice", () => {
  const names = [...MINECRAFT_ACHIEVEMENTS.map(entry => entry.name), ...MINECRAFT_LATER, ...MINECRAFT_LEFT_OUT, ...ADAPTED_FROM_MINECRAFT];
  assert.equal(MINECRAFT_LATER.length, 36);
  assert.equal(MINECRAFT_LEFT_OUT.length, 21);
  assert.equal(names.length, MINECRAFT_TOTAL);
  assert.equal(new Set(names).size, MINECRAFT_TOTAL);
  assert.ok(SKYBLOCK_ACHIEVEMENTS.some(entry => entry.name === 'Adventuring Time'));
});

test('medals follow the approved table: XP 10, 25, 50, and the hard Minecraft ones Silver or Gold', () => {
  assert.deepEqual(MEDAL_XP, { bronze: 10, silver: 25, gold: 50 });
  const medalOf = name => ACHIEVEMENTS.find(entry => entry.name === name).medal;
  for (const name of ['Sniper Duel', 'Overkill', 'Sleep with the Fishes']) {
    assert.equal(medalOf(name), Medal.SILVER, name);
  }
  for (const name of ['The Deep End', 'The Beginning.', 'The End.', 'Over-Overkill', 'Cover me in debris', 'Passing the Time']) {
    assert.equal(medalOf(name), Medal.GOLD, name);
  }
  assert.equal(MINECRAFT_ACHIEVEMENTS.filter(entry => entry.medal === Medal.BRONZE).length, 63);
  const skyblockMedals = SKYBLOCK_ACHIEVEMENTS.map(entry => entry.medal);
  assert.deepEqual([Medal.BRONZE, Medal.SILVER, Medal.GOLD].map(medal => skyblockMedals.filter(entry => entry === medal).length), [17, 11, 6]);
  assert.equal(totalXp(), 63 * 10 + 3 * 25 + 6 * 50 + 17 * 10 + 11 * 25 + 6 * 50);
});

test('field conditions: lists, minimums, one of each group, one whole set, every, and counts', () => {
  assert.ok(matches(on(Evidence.KILL, { type: [M('zombie')] }), { kind: Evidence.KILL, type: M('zombie') }));
  assert.ok(!matches(on(Evidence.KILL, { type: [M('zombie')] }), { kind: Evidence.HIT, type: M('zombie') }));
  assert.ok(matches(on(Evidence.LOOK, { items: [M('a')] }), { kind: Evidence.LOOK, items: [M('b'), M('a')] }));
  assert.ok(!matches(on(Evidence.HIT, { damage: min(18) }), { kind: Evidence.HIT, damage: 17.5 }));
  assert.ok(matches(on(Evidence.LOOK, { items: allOf(['a', 'b'], ['c']) }), { kind: Evidence.LOOK, items: ['b', 'c'] }));
  assert.ok(!matches(on(Evidence.LOOK, { items: allOf(['a', 'b'], ['c']) }), { kind: Evidence.LOOK, items: ['a', 'b'] }));
  assert.ok(matches(on(Evidence.LOOK, { items: oneSetOf(['a', 'b'], ['c', 'd']) }), { kind: Evidence.LOOK, items: ['c', 'd', 'a'] }));
  assert.ok(!matches(on(Evidence.LOOK, { items: oneSetOf(['a', 'b'], ['c', 'd']) }), { kind: Evidence.LOOK, items: ['a', 'd'] }));
  assert.ok(matches(on(Evidence.PLACE, { n: everyIn(['x']) }), { kind: Evidence.PLACE, n: ['x', 'x'] }));
  assert.ok(!matches(on(Evidence.PLACE, { n: everyIn(['x']) }), { kind: Evidence.PLACE, n: [] }));
  assert.ok(matches(on(Evidence.OPEN, { counts: atLeast('c', 5) }), { kind: Evidence.OPEN, counts: { c: 5 } }));
  assert.ok(!matches(on(Evidence.OPEN, { counts: atLeast('c', 5) }), { kind: Evidence.OPEN, counts: null }));
  assert.ok(!matches(on(Evidence.TEAM, { flag: true }), { kind: Evidence.TEAM, flag: 'true' }));
});

test('a count keeps its progress and earns at the target', () => {
  const rule = findAchievement('mob_farmer').rule;
  assert.equal(rule.type, RuleType.COUNT);
  let progress = null;
  for (let kill = 1; kill < 100; kill += 1) {
    const step = advance(rule, progress, { kind: Evidence.KILL, monster: true });
    assert.equal(step.met, false);
    progress = step.progress;
  }
  assert.equal(progress, 99);
  assert.equal(advance(rule, progress, { kind: Evidence.KILL, monster: false }).progress, 99);
  assert.equal(advance(rule, progress, { kind: Evidence.KILL, monster: true }).met, true);
});

test('Something to Grow On: the first sapling to fall earns Bronze and 10 XP owed, once', () => {
  const first = feed(fresh(), { kind: Evidence.SAPLING_DROP });
  assert.deepEqual(first.earned, ['something_to_grow_on']);
  assert.equal(first.record.earned.something_to_grow_on, NOW);
  assert.equal(first.record.xpOwed, 10);
  const again = recordEvidence(first.record, { kind: Evidence.SAPLING_DROP }, NOW + 1);
  assert.equal(again.record, first.record);
  assert.deepEqual(again.earned, []);
});

test('achievements belong to the run: a new run is a blank slate that pays XP again', () => {
  const firstRun = forRun(fresh(), 1);
  assert.equal(firstRun.run, 1);
  assert.equal(forRun(firstRun, 1), firstRun, 'the same run changes nothing');
  assert.equal(forRun(firstRun, null), firstRun, 'no islands (between runs) changes nothing');
  const { record } = feed(firstRun, { kind: Evidence.SAPLING_DROP }, { kind: Evidence.CHALLENGES, completed: 31, ranks: ['sprout'], mode: 'survival' });
  assert.equal(record.xpOwed, 10 + 10 + 10 + 50);
  const paid = takeOwedXp(record);
  assert.equal(paid.xp, 80);
  assert.equal(paid.record.xpOwed, 0);
  assert.equal(paid.record.xpPaid, 80);
  assert.deepEqual(takeOwedXp(paid.record), { record: paid.record, xp: 0 });
  // A new run (Start Over, or a fresh start after a Hardcore death): everything starts over.
  const unpaid = feed(paid.record, { kind: Evidence.KILL, type: 'minecraft:zombie', monster: true }).record;
  const blank = forRun(unpaid, 2);
  assert.deepEqual({ ...blank, earned: { ...blank.earned }, progress: { ...blank.progress } },
    { playerId: 'p', run: 2, earned: {}, progress: {}, xpOwed: unpaid.xpOwed, xpPaid: 0 }, 'XP earned last run and not yet paid is still owed');
  const restarted = feed(blank, { kind: Evidence.RUN, run: 2 }, { kind: Evidence.CHALLENGES, completed: 0, ranks: [], mode: 'hardcore' },
    { kind: Evidence.SAPLING_DROP }, { kind: Evidence.CHALLENGES, completed: 31, ranks: ['sprout'], mode: 'hardcore' });
  assert.ok(restarted.earned.includes('clean_slate') && restarted.earned.includes('completionist') && restarted.earned.includes('something_to_grow_on'));
  assert.equal(restarted.record.xpOwed, unpaid.xpOwed + 10 + 10 + 10 + 10 + 50, 'earned again, paid again');
});

test('a record from before achievements had runs keeps what it holds and takes the current run', () => {
  const { record } = feed(fresh(), { kind: Evidence.SAPLING_DROP });
  assert.equal(record.run, null);
  const adopted = forRun(record, 3);
  assert.equal(adopted.run, 3);
  assert.ok(hasEarned(adopted, 'something_to_grow_on'));
  assert.equal(normalizeAchievementRecord({ ...adopted }).run, 3, 'the run is saved');
});

test('Skyblock rules: islands, the generator, the challenges, expeditions, the team, and the void', () => {
  const own = { own: true };
  const { earned } = feed(fresh(),
    { kind: Evidence.PLACE, block: M('oak_sapling'), ...own },
    { kind: Evidence.PLACE, block: M('dirt'), own: false },
    { kind: Evidence.BREAK, block: M('wheat'), states: { growth: 6 }, ...own },
    { kind: Evidence.BREAK, block: M('wheat'), states: { growth: 7 }, ...own },
    { kind: Evidence.BORN, type: M('cow'), ...own },
    { kind: Evidence.GENERATOR, event: 'tier', tier: 3 },
    { kind: Evidence.MILESTONES, islands: 16 },
    { kind: Evidence.MILESTONES, islands: 17 },
    { kind: Evidence.CHALLENGES, completed: 10, ranks: ['sprout', 'settler', 'builder', 'master'], mode: 'hardcore' },
    { kind: Evidence.EXPEDITION, event: 'entered', expeditionId: 'shipwreck' },
    { kind: Evidence.EXPEDITION, event: 'villager', expeditionId: 'village' },
    { kind: Evidence.TEAM },
    { kind: Evidence.DEATH, cause: 'fall' },
    { kind: Evidence.DEATH, cause: 'void' });
  assert.deepEqual(earned, [
    'second_tree', 'harvest_moon', 'barnyard', 'repopulation', 'copper_generator', 'gilded_generator', 'adventuring_time',
    'sprout', 'settler', 'builder', 'master', 'challenge_accepted', 'iron_will', 'gatecrasher', 'ahoy', 'welcome_home',
    'better_together', 'into_the_void',
  ]);
});

test('generator facts: the first block earns Cobble Together, the first ore both it and Lucky Strike', () => {
  assert.deepEqual(feed(fresh(), { kind: Evidence.GENERATOR, event: 'formed', tier: 1 }).earned, ['cobble_together']);
  assert.deepEqual(feed(fresh(), { kind: Evidence.GENERATOR, event: 'ore', tier: 1 }).earned, ['cobble_together', 'lucky_strike']);
  assert.deepEqual(feed(fresh(), { kind: Evidence.GENERATOR, event: 'tier', tier: 5 }).earned,
    ['copper_generator', 'gilded_generator', 'azure_generator', 'gem_generator']);
});

test('Seen It All gathers different expeditions over time; Breaking New Ground counts only your own islands', () => {
  const ids = findAchievement('seen_it_all').rule.values;
  assert.equal(ids.length, 16);
  const entered = ids.map(expeditionId => ({ kind: Evidence.EXPEDITION, event: 'entered', expeditionId }));
  const almost = feed(fresh(), ...entered.slice(0, -1), entered[0], { kind: Evidence.EXPEDITION, event: 'treasure', expeditionId: ids.at(-1) });
  assert.ok(!hasEarned(almost.record, 'seen_it_all'));
  assert.deepEqual(entryOf(almost.record, findAchievement('seen_it_all')).progress, { have: 15, need: 16 });
  assert.ok(feed(almost.record, entered.at(-1)).earned.includes('seen_it_all'));

  const placed = Array.from({ length: 1000 }, (_, index) => ({ kind: Evidence.PLACE, block: M('dirt'), own: index % 2 === 0 }));
  const half = feed(fresh(), ...placed);
  assert.equal(half.record.progress.breaking_new_ground, 500);
});

test('inventory looks: tools, MOAR Tools of one material, wool over time, armour, and potions', () => {
  const tools = feed(fresh(), look({ items: [M('wooden_pickaxe'), M('stone_shovel'), M('wooden_axe'), M('wooden_hoe')] }));
  assert.ok(tools.earned.includes('time_to_mine') && tools.earned.includes('time_to_farm'));
  assert.ok(!tools.earned.includes('moar_tools'));
  assert.ok(feed(tools.record, look({ items: [M('wooden_pickaxe'), M('wooden_shovel'), M('wooden_axe'), M('wooden_hoe')] })).earned.includes('moar_tools'));

  const colours = findAchievement('rainbow_collection').rule.values;
  const wool = feed(fresh(), look({ items: colours.slice(0, 8) }), look({ items: colours.slice(0, 2) }));
  assert.equal(wool.record.progress.rainbow_collection.length, 8);
  assert.deepEqual(feed(wool.record, look({ items: colours.slice(8) })).earned, ['rainbow_collection']);

  const ironCarried = ['helmet', 'chestplate', 'leggings', 'boots'].map(piece => M(`iron_${piece}`));
  assert.ok(!feed(fresh(), look({ items: ironCarried })).earned.includes('iron_man'));
  assert.ok(feed(fresh(), look({ armor: ironCarried })).earned.includes('iron_man'));
  const netherite = ['helmet', 'chestplate', 'leggings', 'boots'].map(piece => M(`netherite_${piece}`));
  assert.ok(feed(fresh(), look({ items: netherite })).earned.includes('cover_me_in_debris'));

  assert.ok(!feed(fresh(), look({ potions: ['water'] })).earned.includes('local_brewery'));
  assert.ok(feed(fresh(), look({ potions: ['water', 'swiftness'] })).earned.includes('local_brewery'));
  assert.ok(!feed(fresh(), look({ inLava: true })).earned.includes('stayin_frosty'));
  assert.ok(feed(fresh(), look({ inLava: true, effects: ['fire_resistance'] })).earned.includes('stayin_frosty'));
  assert.ok(feed(fresh(), look({ named: [M('blue_shulker_box')] })).earned.includes('organizational_wizard'));
  assert.ok(!feed(fresh(), look({ named: [M('undyed_shulker_box')] })).earned.includes('organizational_wizard'));
});

test('kills and hits: Archer, Sniper Duel at 50 blocks, Camouflage, Overkill, and Over-Overkill with the mace', () => {
  const arrow = M('arrow');
  assert.ok(feed(fresh(), { kind: Evidence.KILL, type: M('creeper'), monster: true, projectile: arrow }).earned.includes('archer'));
  assert.ok(!feed(fresh(), { kind: Evidence.KILL, type: M('creeper'), monster: true, projectile: null }).earned.includes('archer'));
  assert.ok(!feed(fresh(), { kind: Evidence.KILL, type: M('stray'), projectile: arrow, distance: 49.9 }).earned.includes('sniper_duel'));
  assert.ok(feed(fresh(), { kind: Evidence.KILL, type: M('stray'), projectile: arrow, distance: 50 }).earned.includes('sniper_duel'));
  assert.ok(feed(fresh(), { kind: Evidence.KILL, type: M('zombie'), headgear: M('zombie_head') }).earned.includes('camouflage'));
  assert.ok(!feed(fresh(), { kind: Evidence.KILL, type: M('zombie'), headgear: M('creeper_head') }).earned.includes('camouflage'));
  assert.deepEqual(feed(fresh(), { kind: Evidence.HIT, damage: 18, weapon: M('iron_sword') }).earned, ['overkill']);
  assert.deepEqual(feed(fresh(), { kind: Evidence.HIT, damage: 100, weapon: M('iron_sword') }).earned, ['overkill']);
  assert.deepEqual(feed(fresh(), { kind: Evidence.HIT, damage: 100, weapon: M('mace') }).earned, ['overkill', 'over_overkill']);
});

test('placed blocks: scaffolding at the build limit, four sea pickles, a creaking heart between pale oak, a dried ghast in water', () => {
  const place = fields => ({ kind: Evidence.PLACE, own: false, ...fields });
  assert.ok(!feed(fresh(), place({ block: M('scaffolding'), y: 318, dimension: M('overworld') })).earned.includes('top_of_the_world'));
  assert.ok(feed(fresh(), place({ block: M('scaffolding'), y: 319, dimension: M('overworld') })).earned.includes('top_of_the_world'));
  assert.ok(feed(fresh(), place({ block: M('scaffolding'), y: 127, dimension: M('nether') })).earned.includes('top_of_the_world'));
  assert.ok(feed(fresh(), place({ block: M('sea_pickle'), states: { cluster_count: 3 } })).earned.includes('one_pickle_two_pickle'));
  assert.ok(!feed(fresh(), place({ block: M('sea_pickle'), states: { cluster_count: 2 } })).earned.includes('one_pickle_two_pickle'));
  assert.ok(feed(fresh(), place({ block: M('creaking_heart'), axisNeighbours: [M('pale_oak_log'), M('pale_oak_log')] })).earned.includes('heart_transplanter'));
  assert.ok(!feed(fresh(), place({ block: M('creaking_heart'), axisNeighbours: [M('pale_oak_log'), M('air')] })).earned.includes('heart_transplanter'));
  assert.ok(feed(fresh(), place({ block: M('dried_ghast'), waterlogged: true })).earned.includes('stay_hydrated'));
});

test('time: Free Diver at two minutes under water, Sleep with the Fishes at a day, Passing the Time after 2,000 minutes', () => {
  assert.deepEqual(feed(fresh(), { kind: Evidence.UNDERWATER, seconds: 119 }).earned, []);
  assert.deepEqual(feed(fresh(), { kind: Evidence.UNDERWATER, seconds: 1200 }).earned, ['free_diver', 'sleep_with_the_fishes']);
  const minutes = Array.from({ length: 1999 }, () => ({ kind: Evidence.PLAYED }));
  const played = feed(fresh(), ...minutes);
  assert.equal(played.record.progress.passing_the_time, 1999);
  assert.deepEqual(feed(played.record, { kind: Evidence.PLAYED }).earned, ['passing_the_time']);
});

test('crops count only at full growth; derived facts come from the domain, not the game', () => {
  assert.ok(isFullyGrown(M('nether_wart'), { age: 3 }));
  assert.ok(!isFullyGrown(M('nether_wart'), { age: 2 }));
  assert.ok(!isFullyGrown(M('dirt'), { growth: 7 }));
  assert.equal(describeEvidence({ kind: 'nonsense' }), null);
  assert.equal(describeEvidence({ kind: Evidence.BREAK, block: M('carrots'), states: { growth: 7 } }).grown, true);
});

test('records drop unknown ids and bad numbers, and keep earned achievements apart from progress', () => {
  const record = normalizeAchievementRecord({
    playerId: 'p', earned: { sprout: 5, gone: 1, master: 'soon' }, progress: { mob_farmer: 12, sprout: 3, rainbow_collection: [M('red_wool'), 'x'] },
    xpOwed: -4, xpPaid: 30,
  });
  assert.deepEqual(record.earned, { sprout: 5, master: 0 });
  assert.deepEqual(record.progress, { mob_farmer: 12, rainbow_collection: [M('red_wool')] });
  assert.equal(record.xpOwed, 0);
  assert.equal(record.xpPaid, 30);
  assert.throws(() => normalizeAchievementRecord({}), /player id/);
  assert.equal(earnedCount(record), 2);
});

test('secret achievements stay hidden until earned', () => {
  const secret = findAchievement('clean_slate');
  assert.deepEqual([entryOf(fresh(), secret).name, entryOf(fresh(), secret).what], ['???', 'A secret achievement']);
  const { record } = feed(fresh(), { kind: Evidence.RUN, run: 2 });
  assert.equal(entryOf(record, secret).name, 'Clean Slate');
  assert.equal(entryOf(record, secret).earnedAt, NOW);
  assert.equal(entryOf(fresh(), findAchievement('bad_feeling')).what, 'Drink an Ominous Bottle');
});

test('every expedition has at least one achievement of its own, and each is earned by what happens there', () => {
  assert.deepEqual(Object.keys(EXPEDITION_ACHIEVEMENTS).sort(), EXPEDITIONS.map(entry => entry.id).sort());
  for (const [expeditionId, ids] of Object.entries(EXPEDITION_ACHIEVEMENTS)) {
    assert.ok(ids.length >= 1, `${expeditionId} has an achievement`);
    for (const id of ids) {
      assert.ok(findAchievement(id), `${expeditionId}: ${id} is an achievement`);
    }
  }
  const M = name => `minecraft:${name}`;
  const earns = (id, evidence) => feed(fresh(), evidence).earned.includes(id);
  assert.ok(earns('crying_shame', look({ items: [M('crying_obsidian')] })));
  assert.ok(!earns('crying_shame', look({ items: [M('obsidian')] })));
  assert.ok(earns('dungeon_crawler', { kind: Evidence.EXPEDITION, event: 'entered', expeditionId: 'dungeon' }));
  assert.ok(!earns('dungeon_crawler', { kind: Evidence.EXPEDITION, event: 'entered', expeditionId: 'mineshaft' }));
  assert.ok(earns('shine_bright', look({ items: [M('amethyst_shard')] })));
  assert.ok(earns('unearthed', { kind: Evidence.USE_ON, block: M('suspicious_gravel'), item: M('brush') }));
  assert.ok(!earns('unearthed', { kind: Evidence.USE_ON, block: M('suspicious_gravel'), item: null }), 'with a brush');
  assert.ok(earns('creepy_crawlies', { kind: Evidence.KILL, type: M('cave_spider'), monster: true, projectile: null, distance: 2, headgear: null }));
  assert.ok(!earns('creepy_crawlies', { kind: Evidence.KILL, type: M('spider'), monster: true, projectile: null, distance: 2, headgear: null }));
  assert.ok(earns('defused', { kind: Evidence.BREAK, block: M('tnt'), states: {}, own: false }), 'anywhere, the desert temple too');
  assert.ok(earns('trip_hazard', { kind: Evidence.BREAK, block: M('trip_wire'), states: {}, own: false }));
  assert.ok(earns('echoes_of_the_deep', look({ items: [M('echo_shard')] })));
});
