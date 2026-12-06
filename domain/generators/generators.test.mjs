import test from 'node:test';
import assert from 'node:assert/strict';

import { GENERATOR_TIERS, MAX_TIER, ODDS_SCALE, BASE, rollGeneratorBlock, nextUpgrade, tierInfo } from './generator-tiers.js';
import { emptyGeneratorRecord, normalizeGeneratorRecord, forRun, tierForSlot, upgradeProgress, upgradeGenerator } from './generator-record.js';
import { isGeneratorSpot } from './generator-spot.js';

const M = id => `minecraft:${id}`;

test('every tier has odds that add up, and better tiers only add ores', () => {
  assert.equal(MAX_TIER, 5);
  let previousOres = new Set();
  for (const entry of GENERATOR_TIERS) {
    assert.equal(Object.values(entry.odds).reduce((sum, weight) => sum + weight, 0), ODDS_SCALE, `tier ${entry.tier}`);
    const ores = new Set(Object.keys(entry.odds).filter(key => key !== BASE));
    assert.ok([...previousOres].every(ore => ores.has(ore)), `tier ${entry.tier} keeps every earlier ore`);
    previousOres = ores;
  }
  assert.equal(tierInfo(5).odds[M('diamond_ore')], 40, 'diamond is 0.4% at the top');
  assert.equal(tierInfo(5).odds[M('emerald_ore')], 75);
  assert.equal(tierInfo(2).odds[M('copper_ore')], 500, 'Copper makes copper at 5%, for the 32 ingots Gilded costs');
  const oreShare = tier => ODDS_SCALE - tierInfo(tier).odds[BASE];
  for (let tier = 2; tier <= MAX_TIER; tier += 1) {
    assert.ok(oreShare(tier) - oreShare(tier - 1) >= 300, `tier ${tier} adds at least 3% more ore than tier ${tier - 1}`);
  }
  assert.equal(tierInfo(1).odds[M('iron_ore')], 250, 'tier 1 iron is 2.5%, half of the first release');
  assert.equal(tierInfo(1).odds[M('diamond_ore')], undefined);
  assert.throws(() => tierInfo(6), /no generator tier 6/);
});

test('each upgrade is paid with what the tier before it unlocks', () => {
  const smelted = { [M('coal_ore')]: M('coal'), [M('iron_ore')]: M('iron_ingot'), [M('copper_ore')]: M('copper_ingot'), [M('gold_ore')]: M('gold_ingot'), [M('redstone_ore')]: M('redstone'), [M('lapis_ore')]: M('lapis_lazuli') };
  for (let tier = 1; tier < MAX_TIER; tier += 1) {
    const reachable = new Set([M('cobblestone'), ...Object.keys(tierInfo(tier).odds).map(block => smelted[block]).filter(Boolean)]);
    for (const { item } of nextUpgrade(tier).cost) {
      assert.ok(reachable.has(item), `tier ${tier + 1} needs ${item}, which tier ${tier} cannot make`);
    }
  }
  assert.equal(nextUpgrade(MAX_TIER), null);
  assert.deepEqual(nextUpgrade(4).cost.map(line => `${line.count} ${line.item}`), [
    `1024 ${M('cobblestone')}`, `128 ${M('iron_ingot')}`, `64 ${M('gold_ingot')}`, `128 ${M('redstone')}`, `64 ${M('lapis_lazuli')}`,
  ]);
});

test('rolls follow the odds table and cover the whole range', () => {
  assert.equal(rollGeneratorBlock(1, 0), null, 'the low end keeps the cobblestone');
  assert.equal(rollGeneratorBlock(1, 0.9249), null);
  assert.equal(rollGeneratorBlock(1, 0.925), M('coal_ore'));
  assert.equal(rollGeneratorBlock(1, 0.999), M('iron_ore'));
  assert.equal(rollGeneratorBlock(5, 0.9999), M('diamond_ore'));
  const counts = {};
  for (let point = 0; point < ODDS_SCALE; point += 1) {
    const block = rollGeneratorBlock(5, point / ODDS_SCALE) ?? BASE;
    counts[block] = (counts[block] ?? 0) + 1;
  }
  assert.deepEqual(counts, { ...tierInfo(5).odds });
});

test('upgrades need everything at once and take exactly the cost', () => {
  const record = forRun(emptyGeneratorRecord('p'), { run: 1, slot: 4 }).record;
  const short = { [M('cobblestone')]: 300, [M('coal')]: 32, [M('iron_ingot')]: 10 };
  assert.equal(upgradeProgress(record, short).ready, false);
  assert.throws(() => upgradeGenerator(record, short), /6 more iron ingot/);
  const result = upgradeGenerator(record, { ...short, [M('iron_ingot')]: 16 });
  assert.equal(result.record.tier, 2);
  assert.equal(result.tier.name, 'Copper');
  assert.deepEqual(result.take, tierInfo(2).cost);
  const top = normalizeGeneratorRecord({ ...record, tier: 5 });
  assert.equal(upgradeProgress(top, {}), null);
  assert.throws(() => upgradeGenerator(top, {}), /already at the top tier/);
});

test('the tier belongs to the run and only applies on the owner\'s archipelago', () => {
  const record = normalizeGeneratorRecord({ playerId: 'p', run: 1, slot: 4, tier: 3 });
  assert.equal(tierForSlot(record, 4), 3);
  assert.equal(tierForSlot(record, 9), 1);
  assert.equal(tierForSlot(null, 4), 1);
  assert.equal(forRun(record, { run: 1, slot: 4 }).record, record);
  const restarted = forRun(record, { run: 2, slot: 9 });
  assert.equal(restarted.restarted, true);
  assert.equal(restarted.record.tier, 1);
  assert.equal(normalizeGeneratorRecord({ playerId: 'p', tier: 99 }).tier, 1);
});

test('a generator spot is broken cobblestone or stone touching lava and water', () => {
  assert.equal(isGeneratorSpot(M('cobblestone'), [M('lava'), M('flowing_water'), M('glass')]), true);
  assert.equal(isGeneratorSpot(M('stone'), [M('flowing_lava'), M('water')]), true);
  assert.equal(isGeneratorSpot(M('cobblestone'), [M('lava'), M('glass')]), false, 'no water');
  assert.equal(isGeneratorSpot(M('cobblestone'), [M('water')]), false, 'no lava');
  assert.equal(isGeneratorSpot(M('dirt'), [M('lava'), M('water')]), false, 'not a generator block');
});
