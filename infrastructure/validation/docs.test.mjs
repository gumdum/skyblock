// The player docs list every challenge, reward, milestone, achievement, and Exchange price. This keeps them in step with the
// game, and checks that every relative link in the docs points at a file that exists.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { CHALLENGES, TIERS, challengesIn } from '../../domain/challenges/challenge-catalog.js';
import { STARTER_KIT } from '../../domain/challenges/challenge-record.js';
import { DAILY_REWARDS } from '../../domain/challenges/daily-reward.js';
import { BIOME_THEMES } from '../../domain/islands/biome-themes.js';
import { ITEM_MILESTONES, HARDCORE_STREAKS, ALL_ISLANDS_MILESTONE, visitMilestoneId, milestoneTitle } from '../../domain/players/milestones.js';
import { rewardText, itemLabel } from '../../presentation/forms/challenges-forms.js';
import { GENERATOR_TIERS, BASE } from '../../domain/generators/generator-tiers.js';
import { percent } from '../../presentation/forms/generators-forms.js';
import { ACHIEVEMENTS } from '../../domain/achievements/achievement-catalog.js';
import { MINECRAFT_LATER, MINECRAFT_LEFT_OUT } from '../../domain/achievements/minecraft-achievements.js';
import { EXCHANGE_BUYS, EXCHANGE_SELLS } from '../../domain/economy/exchange-catalog.js';
import { PLOT_PRICE, SHOPS_PER_PLOT, IDLE_RECLAIM_MS } from '../../domain/economy/plots.js';
import { PLOT_COUNT } from '../../domain/economy/trading-hall.js';
import { FELLING_LIMITS } from '../../domain/lumberjack/tree-felling.js';
import { durabilityBudget, payForLogs } from '../../domain/lumberjack/axe-wear.js';
import { CODES_PER_DAY, CODE_LIFETIME_MS, NIGHTS_OFFERED, SNAPSHOT_HOUR_UTC } from '../../domain/island-export/download-request.js';
import { RETENTION_GRACE_MS, MAX_FILE_BYTES } from '../../domain/island-export/download-registry.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
// Git for Windows checks text files out with CRLF (core.autocrlf), so lines are compared without the \r.
const read = path => readFileSync(join(ROOT, path), 'utf8').replace(/\r\n/g, '\n');
const KIND = { collect: 'Collect', craft: 'Craft', build: 'Build' };

test('docs/challenges.md lists every challenge, daily reward, and kit item exactly', () => {
  const doc = read('docs/challenges.md');
  for (const tier of TIERS) {
    assert.match(doc, new RegExp(`### .*Tier ${tier.number}: ${tier.name}\\n`));
    challengesIn(tier.id).forEach((entry, index) => {
      const row = `| ${index + 1} | **${entry.title}** | `;
      const line = doc.split('\n').find(text => text.startsWith(row));
      assert.ok(line, `missing row for ${entry.id}`);
      assert.ok(line.endsWith(` ${KIND[entry.kind]} | ${entry.what} | ${rewardText(entry.rewards)} |`), `${entry.id} row differs: ${line}`);
    });
  }
  assert.equal(doc.split('\n').filter(text => /^\| \d+ \| \*\*/.test(text)).length, CHALLENGES.length, 'no extra challenges');
  assert.ok(doc.includes(`${CHALLENGES.length} one-time challenges`));
  DAILY_REWARDS.forEach((rewards, index) => {
    const label = index === DAILY_REWARDS.length - 1 ? `Day ${index + 1} and every day after` : `Day ${index + 1}`;
    assert.match(doc, new RegExp(`\\| \\S+ ${label} \\| ${rewardText(rewards).replace(/[×]/g, '\\$&')} \\|`), `daily day ${index + 1}`);
  });
  for (const { item, count } of STARTER_KIT) {
    assert.match(doc, new RegExp(`\\| \\S+ ${itemLabel(item)} \\| ${count} \\|`), `kit ${item}`);
  }
});

test('docs/achievements.md lists every milestone', () => {
  const doc = read('docs/achievements.md');
  const ids = [...BIOME_THEMES.map(theme => visitMilestoneId(theme.id)), ALL_ISLANDS_MILESTONE, ...ITEM_MILESTONES.map(entry => entry.id), ...HARDCORE_STREAKS.map(days => `hardcore:${days}`)];
  for (const id of ids) {
    assert.ok(doc.includes(milestoneTitle(id)), `missing ${id}`);
  }
  assert.ok(doc.includes(`there are **${ids.length}**`) || doc.includes(`There are **${ids.length}**`), `the page should say there are ${ids.length}`);
  assert.ok(read('docs/README.md').includes(`All ${ids.length} milestones`));
});

test('docs/achievements.md lists every achievement with its medal, and the Minecraft ones left for later', () => {
  const doc = read('docs/achievements.md');
  const medals = { bronze: '🥉 Bronze', silver: '🥈 Silver', gold: '🥇 Gold' };
  const rows = doc.split('\n').filter(line => line.startsWith('| '));
  for (const achievement of ACHIEVEMENTS) {
    const name = achievement.name.replace(/\|/g, '\\|');
    const row = rows.find(line => line.startsWith(`| ${name} |`) || line.startsWith(`| ${name} *(secret)* |`));
    assert.ok(row, `missing ${achievement.name}`);
    assert.ok(row.endsWith(`| ${medals[achievement.medal]} |`), `${achievement.name} should be ${achievement.medal}`);
  }
  for (const name of [...MINECRAFT_LATER, ...MINECRAFT_LEFT_OUT]) {
    assert.ok(doc.includes(name), `missing ${name}`);
  }
  assert.ok(doc.includes(`**${ACHIEVEMENTS.length}** of them`));
});

test('docs/generators.md lists every tier\'s odds and cost exactly', () => {
  const doc = read('docs/generators.md');
  const ores = ['coal', 'iron', 'copper', 'gold', 'redstone', 'lapis', 'emerald', 'diamond'].map(name => `minecraft:${name}_ore`);
  for (const tier of GENERATOR_TIERS) {
    assert.deepEqual(Object.keys(tier.odds).filter(key => key !== BASE && !ores.includes(key)), [], `tier ${tier.tier} has an ore the docs table lacks`);
    const cells = [tier.odds[BASE], ...ores.map(ore => tier.odds[ore])].map(weight => (weight ? percent(weight) : '')).join(' | ');
    assert.ok(doc.includes(` ${tier.tier} ${tier.name} | ${cells} |`), `odds row for tier ${tier.tier}`);
    if (tier.cost.length) {
      const cost = tier.cost.map(line => `${itemLabel(line.item)} ×${line.count}`).join(', ');
      assert.ok(doc.includes(` Tier ${tier.tier} ${tier.name} | ${cost} |`), `cost row for tier ${tier.tier}`);
    }
  }
});

test('docs/economy.md lists every Exchange price exactly, and the plot numbers', () => {
  const doc = read('docs/economy.md');
  const section = heading => doc.split(`### ${heading}`)[1].split('\n## ')[0].split('\n###')[0];
  for (const [heading, lines] of [['The Exchange buys', EXCHANGE_BUYS], ['The Exchange sells', EXCHANGE_SELLS]]) {
    const rows = section(heading).split('\n').filter(text => /^\| [A-Z]/.test(text) && !text.startsWith('| Item'));
    assert.deepEqual(rows, lines.map(line => `| ${itemLabel(line.item)} | ${line.bundle} | ${line.coins} |`), heading);
  }
  assert.ok(doc.includes(`costs **${PLOT_PRICE} coins**`));
  assert.ok(doc.includes(`${PLOT_COUNT} plots of 11 x 11`));
  assert.ok(doc.includes(`Up to **${SHOPS_PER_PLOT}** shop chests per plot`));
  assert.ok(doc.includes(`for ${IDLE_RECLAIM_MS / (24 * 60 * 60 * 1000)} days`));
});

test('docs/playing.md gives the lumberjack\'s limits and axe wear as the game has them', () => {
  const doc = read('docs/playing.md');
  assert.ok(doc.includes(`up to **${FELLING_LIMITS.maxLogs} logs**`));
  assert.ok(doc.includes(`up to **${FELLING_LIMITS.reach} blocks** out to the side and\n  **${FELLING_LIMITS.height}** up`));
  // An iron axe (250) felling 5-log oaks: the chop itself costs 1, the axe pays for the other 4.
  const always = { next: () => 0 };
  let damage = 0;
  let oaks = 0;
  while (durabilityBudget({ damage, max: 250 }) >= 4) {
    damage += 1 + payForLogs({ logs: 4, budget: durabilityBudget({ damage: damage + 1, max: 250 }), random: always }).damage;
    oaks += 1;
  }
  assert.equal(oaks, 50);
  assert.ok(doc.includes('An iron axe\n  (250) fells about 50 oaks.'));
});

test('the island download docs give the code rules as the game has them', () => {
  const playing = read('docs/playing.md');
  assert.ok(playing.includes(`kept for\n  **${NIGHTS_OFFERED} nights**`));
  assert.ok(playing.includes(`good for **${CODE_LIFETIME_MS / (60 * 60 * 1000)} hours**`));
  assert.ok(playing.includes(`You can get **${CODES_PER_DAY} codes a day**`));
  const guide = read('docs/island-downloads.md');
  assert.ok(guide.includes(`it lasts **${CODE_LIFETIME_MS / (60 * 60 * 1000)} hours**`));
  assert.ok(guide.includes(`a player can make **${CODES_PER_DAY} codes a day**`));
  assert.ok(guide.includes(`copies are taken at\n  0${SNAPSHOT_HOUR_UTC}:00 UTC`));
  assert.ok(read('README.md').includes(`from any of the last ${NIGHTS_OFFERED} nights`));
  assert.ok(guide.includes(`deleted ${RETENTION_GRACE_MS / (60 * 60 * 1000)} hour after the code expires`));
  assert.ok(guide.includes(`Files are at most ${MAX_FILE_BYTES / 1024 ** 3} GiB`));
});

test('every relative link in the README and docs points at a file that exists', () => {
  const pages = ['README.md', 'PHASE-2.md', ...readdirSync(join(ROOT, 'docs')).filter(name => name.endsWith('.md')).map(name => `docs/${name}`)];
  for (const page of pages) {
    for (const [, target] of read(page).matchAll(/\]\(([^)#\s]+)(?:#[^)]*)?\)/g)) {
      if (/^[a-z]+:/.test(target)) {
        continue;
      }
      assert.ok(existsSync(resolve(ROOT, dirname(page), target)), `${page} links to missing ${target}`);
    }
  }
});
