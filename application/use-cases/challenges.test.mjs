import test from 'node:test';
import assert from 'node:assert/strict';

import { createChallenges } from './challenges/challenges.js';
import { slotCenter } from '../../domain/island-grid/archipelago-slots.js';
import { challengesIn } from '../../domain/challenges/challenge-catalog.js';
import { CHALLENGE_FACT_ROUTE, parseChallengeFact } from '../ports/skyblock-companion-contract.js';

const memory = keyOf => {
  const map = new Map();
  return { get: key => map.get(key) ?? null, save: value => map.set(keyOf(value), value), all: () => [...map.values()] };
};

function setup() {
  const state = { today: 1000, carried: {}, around: null, given: [], published: [], level: 0, spent: [] };
  const challenges = createChallenges({
    challengeRecords: memory(record => record.playerId),
    playerFacts: memory(fact => fact.playerId),
    calendar: { today: () => state.today },
    inventories: { counts: () => ({ ...state.carried }), give: (playerId, items) => state.given.push(...items.map(item => ({ playerId, ...item }))) },
    surroundings: { blockCounts: () => state.around },
    experience: {
      levelOf: () => state.level,
      spendLevels: (playerId, levels) => {
        state.level -= levels;
        state.spent.push(levels);
      },
    },
    companionBus: { publish: (route, payload) => state.published.push({ route, payload: JSON.parse(JSON.stringify(payload)) }) },
  });
  return { challenges, state };
}

const fact = (run, slot) => ({ playerId: 'p', name: 'Pat', active: true, mode: 'survival', slot, run });

test('nothing pays out before the player has an island', () => {
  const { challenges, state } = setup();
  state.carried = { 'minecraft:oak_log': 64 };
  assert.throws(() => challenges.complete('p', 'timber'), /Start your island first/);
  assert.throws(() => challenges.claimDaily('p'), /Start your island first/);
  assert.equal(challenges.giveStarterKitIfDue('p'), null);
  assert.equal(challenges.dailyAvailable('p'), false);
  assert.equal(challenges.overview('p').hasIsland, false);
});

test('a first-run player gets the kit once, completes challenges, and claims a daily reward', () => {
  const { challenges, state } = setup();
  challenges.recordPlayer(fact(1, 4));
  assert.equal(challenges.giveStarterKitIfDue('p').length, 3);
  assert.equal(challenges.giveStarterKitIfDue('p'), null);
  state.given.length = 0;

  state.carried = { 'minecraft:oak_log': 9, 'minecraft:spruce_log': 9 };
  const tier = challenges.tierView('p', 'sprout');
  assert.deepEqual(tier.challenges.find(entry => entry.challenge.id === 'timber').progress, { have: 18, need: 16, met: true });
  const result = challenges.complete('p', 'timber');
  assert.equal(result.challenge.id, 'timber');
  assert.deepEqual(state.given, [{ playerId: 'p', item: 'minecraft:bone_meal', count: 8 }]);
  assert.equal(challenges.overview('p').done, 1);

  assert.equal(challenges.dailyAvailable('p'), true);
  assert.equal(challenges.claimDaily('p').streak, 1);
  assert.equal(challenges.dailyAvailable('p'), false);
  state.today += 1;
  assert.equal(challenges.claimDaily('p').streak, 2);
});

test('build challenges check placed blocks on your own archipelago only', () => {
  const { challenges, state } = setup();
  challenges.recordPlayer(fact(1, 4));
  state.carried = {
    'minecraft:oak_log': 16, 'minecraft:cobblestone': 32, 'minecraft:crafting_table': 1, 'minecraft:stone_pickaxe': 1, 'minecraft:furnace': 1,
    'minecraft:iron_ingot': 8, 'minecraft:iron_pickaxe': 1, 'minecraft:sugar_cane': 16, 'minecraft:bread': 16, 'minecraft:glass': 16,
  };
  state.carried = {
    ...state.carried, 'minecraft:oak_sapling': 4, 'minecraft:wheat': 16, 'minecraft:torch': 16,
    'minecraft:clay_ball': 8, 'minecraft:white_wool': 8, 'minecraft:bone_meal': 16,
  };
  state.level = 30;
  for (const tierId of ['sprout', 'settler']) {
    for (const entry of challengesIn(tierId)) {
      challenges.complete('p', entry.id);
    }
    challenges.rankUp('p', tierId);
  }
  state.around = { counts: { 'minecraft:farmland': 20 }, position: { ...slotCenter(9), y: 64 }, dimensionId: 'minecraft:overworld' };
  // The Builder page checks the blocks once as it opens: off your islands, no counts.
  const offIsland = challenges.tierView('p', 'builder');
  assert.deepEqual(offIsland.build, { onOwnIsland: false });
  assert.equal(offIsland.challenges.find(entry => entry.challenge.id === 'farmland').progress.have, null);
  assert.throws(() => challenges.complete('p', 'farmland'), /your own islands/);
  state.around = { ...state.around, position: { ...slotCenter(4), y: 64 }, counts: { 'minecraft:farmland': 20, 'minecraft:torch': 3 } };
  const onIsland = challenges.tierView('p', 'builder');
  assert.deepEqual(onIsland.build, { onOwnIsland: true });
  const progress = id => onIsland.challenges.find(entry => entry.challenge.id === id).progress;
  assert.deepEqual(progress('farmland'), { have: 20, need: 16, met: true }, 'Ready on the page');
  assert.deepEqual(progress('lit_up'), { have: 3, need: 8, met: false });
  assert.equal(challenges.tierView('p', 'sprout').build, null, 'a tier without build challenges does not look');
  assert.equal(challenges.complete('p', 'farmland').challenge.id, 'farmland');
});

test('the Builder page looks at the blocks once per opening, and not once every build challenge is done', () => {
  const { challenges, state } = setup();
  let scans = 0;
  const around = { counts: {}, position: { ...slotCenter(4), y: 64 }, dimensionId: 'minecraft:overworld' };
  challenges.recordPlayer(fact(1, 4));
  // Open the Builder tier the quick way: a record that has ranked up Sprout and Settler.
  state.level = 100;
  state.carried = Object.fromEntries(['sprout', 'settler'].flatMap(tierId => challengesIn(tierId)).flatMap(entry => entry.requirement.ids.map(id => [id, 64])));
  for (const tierId of ['sprout', 'settler']) {
    for (const entry of challengesIn(tierId)) {
      challenges.complete('p', entry.id);
    }
    challenges.rankUp('p', tierId);
  }
  Object.defineProperty(state, 'around', { get: () => { scans += 1; return around; } });
  challenges.tierView('p', 'builder');
  assert.equal(scans, 1, 'one look per page opening');
  challenges.tierView('p', 'settler');
  assert.equal(scans, 1, 'other tiers do not look');
  around.counts = Object.fromEntries(challengesIn('builder').flatMap(entry => entry.requirement.ids.map(id => [id, 64])));
  for (const entry of challengesIn('builder')) {
    challenges.complete('p', entry.id);
  }
  const before = scans;
  assert.equal(challenges.tierView('p', 'builder').build, null);
  assert.equal(scans, before, 'nothing left to check');
});

test('a Hardcore restart starts challenges over and gives a fresh kit', () => {
  const { challenges, state } = setup();
  challenges.recordPlayer(fact(1, 4));
  challenges.giveStarterKitIfDue('p');
  state.carried = { 'minecraft:cobblestone': 40 };
  challenges.complete('p', 'cobblestone');
  challenges.recordPlayer({ ...fact(2, 11), mode: 'hardcore' });
  assert.equal(challenges.overview('p').done, 0);
  assert.equal(challenges.giveStarterKitIfDue('p').length, 3, 'the new run gets its own kit');
  assert.equal(challenges.giveStarterKitIfDue('p'), null, 'only once');
  assert.equal(challenges.complete('p', 'cobblestone').challenge.id, 'cobblestone', 'it can be earned again on the new run');
});

test('challenge facts go out when a run starts, on each completion, and on request', () => {
  const { challenges, state } = setup();
  challenges.recordPlayer(fact(1, 4));
  assert.deepEqual(state.published.at(-1), { route: CHALLENGE_FACT_ROUTE, payload: { playerId: 'p', run: 1, completed: [], ranks: [] } });
  state.carried = { 'minecraft:oak_log': 16 };
  challenges.complete('p', 'timber');
  assert.deepEqual(state.published.at(-1).payload, { playerId: 'p', run: 1, completed: ['timber'], ranks: [] });
  const before = state.published.length;
  challenges.claimDaily('p');
  assert.equal(state.published.length, before, 'a daily reward does not change the fact');
  challenges.recordPlayer(fact(2, 7));
  assert.deepEqual(state.published.at(-1).payload, { playerId: 'p', run: 2, completed: [], ranks: [] }, 'a Hardcore restart clears them');
  state.published.length = 0;
  challenges.publishAll();
  assert.deepEqual(state.published.map(entry => entry.payload.playerId), ['p']);
});

test('challenge facts parse defensively', () => {
  assert.equal(parseChallengeFact('nope'), null);
  assert.equal(parseChallengeFact(JSON.stringify({ playerId: 'p' })), null);
  const parsed = parseChallengeFact(JSON.stringify({ playerId: ' p ', run: 0, completed: ['timber', 'timber', 'Bad Id', 7, 'iron'] }));
  assert.deepEqual({ ...parsed, completed: [...parsed.completed], ranks: [...parsed.ranks] }, { playerId: 'p', run: null, completed: ['timber', 'iron'], ranks: [] }, 'a 1.3.0 fact has no ranks');
  const ranked = parseChallengeFact(JSON.stringify({ playerId: 'p', run: 2, completed: [], ranks: ['sprout', 'sprout', 'Bad Id', 3] }));
  assert.deepEqual([...ranked.ranks], ['sprout']);
});

test('Rank Up spends levels only when it succeeds, and goes out in the challenge fact', () => {
  const { challenges, state } = setup();
  assert.throws(() => challenges.rankUp('p', 'sprout'), /Start your island first/);
  challenges.recordPlayer(fact(1, 4));
  state.level = 50;
  assert.throws(() => challenges.rankUp('p', 'sprout'), /Finish every Sprout challenge first \(0\/8\)/);
  state.carried = {
    'minecraft:oak_log': 16, 'minecraft:cobblestone': 32, 'minecraft:crafting_table': 1, 'minecraft:stone_pickaxe': 1, 'minecraft:furnace': 1,
    'minecraft:oak_sapling': 4, 'minecraft:wheat': 16, 'minecraft:torch': 16,
  };
  for (const entry of challengesIn('sprout')) {
    challenges.complete('p', entry.id);
  }
  state.level = 6;
  assert.equal(challenges.overview('p').tiers[0].ready, true);
  assert.equal(challenges.tierView('p', 'sprout').rank.affordable, false);
  assert.throws(() => challenges.rankUp('p', 'sprout'), /You need 4 more levels/);
  assert.deepEqual(state.spent, [], 'nothing taken');
  state.level = 12;
  const result = challenges.rankUp('p', 'sprout');
  assert.equal(result.tier.name, 'Sprout');
  assert.equal(result.next.name, 'Settler');
  assert.deepEqual(state.spent, [10]);
  assert.equal(state.level, 2, 'the levels are used up');
  assert.equal(challenges.overview('p').title.name, 'Sprout');
  assert.equal(challenges.overview('p').tiers[1].open, true);
  const last = state.published[state.published.length - 1].payload;
  assert.deepEqual(last.ranks, ['sprout']);
  assert.throws(() => challenges.rankUp('p', 'sprout'), /already ranked up/);
  challenges.recordPlayer({ ...fact(2, 11), mode: 'hardcore' });
  assert.equal(challenges.overview('p').title, null, 'a new run ranks up again');
});

test('the operator can finish every challenge and rank on an islander\'s run, with no rewards', async () => {
  const { CHALLENGES, TIERS } = await import('../../domain/challenges/challenge-catalog.js');
  const { challenges, state } = setup();
  assert.throws(() => challenges.completeEverything('Pat'), { code: 'unknown_player' }, 'no island yet');
  challenges.recordPlayer(fact(1, 4));
  state.published.length = 0;
  const done = challenges.completeEverything(' pat ');
  assert.deepEqual(done, { name: 'Pat', completed: CHALLENGES.length, ranks: TIERS.map(tier => tier.id) });
  assert.equal(challenges.overview('p').hasIsland, true);
  assert.deepEqual(state.given, [], 'no items');
  assert.deepEqual(state.spent, [], 'no levels spent');
  const last = state.published.at(-1).payload;
  assert.equal(last.completed.length, CHALLENGES.length);
  assert.deepEqual(last.ranks, TIERS.map(tier => tier.id));
});
