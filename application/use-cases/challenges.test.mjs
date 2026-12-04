import test from 'node:test';
import assert from 'node:assert/strict';

import { createChallenges } from './challenges/challenges.js';
import { slotCenter } from '../../domain/island-grid/archipelago-slots.js';
import { challengesIn, UNLOCK_AFTER } from '../../domain/challenges/challenge-catalog.js';
import { CHALLENGE_FACT_ROUTE, parseChallengeFact } from '../ports/skyblock-companion-contract.js';

const memory = keyOf => {
  const map = new Map();
  return { get: key => map.get(key) ?? null, save: value => map.set(keyOf(value), value), all: () => [...map.values()] };
};

function setup() {
  const state = { today: 1000, carried: {}, around: null, given: [], published: [] };
  const challenges = createChallenges({
    challengeRecords: memory(record => record.playerId),
    playerFacts: memory(fact => fact.playerId),
    calendar: { today: () => state.today },
    inventories: { counts: () => ({ ...state.carried }), give: (playerId, items) => state.given.push(...items.map(item => ({ playerId, ...item }))) },
    surroundings: { blockCounts: () => state.around },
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
  for (const entry of [...challengesIn('sprout').slice(0, UNLOCK_AFTER), ...challengesIn('settler').slice(0, UNLOCK_AFTER)]) {
    challenges.complete('p', entry.id);
  }
  state.around = { counts: { 'minecraft:farmland': 20 }, position: { ...slotCenter(9), y: 64 }, dimensionId: 'minecraft:overworld' };
  assert.throws(() => challenges.complete('p', 'farmland'), /your own islands/);
  state.around = { ...state.around, position: { ...slotCenter(4), y: 64 } };
  assert.equal(challenges.complete('p', 'farmland').challenge.id, 'farmland');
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
  assert.deepEqual(state.published.at(-1), { route: CHALLENGE_FACT_ROUTE, payload: { playerId: 'p', run: 1, completed: [] } });
  state.carried = { 'minecraft:oak_log': 16 };
  challenges.complete('p', 'timber');
  assert.deepEqual(state.published.at(-1).payload, { playerId: 'p', run: 1, completed: ['timber'] });
  const before = state.published.length;
  challenges.claimDaily('p');
  assert.equal(state.published.length, before, 'a daily reward does not change the fact');
  challenges.recordPlayer(fact(2, 7));
  assert.deepEqual(state.published.at(-1).payload, { playerId: 'p', run: 2, completed: [] }, 'a Hardcore restart clears them');
  state.published.length = 0;
  challenges.publishAll();
  assert.deepEqual(state.published.map(entry => entry.payload.playerId), ['p']);
});

test('challenge facts parse defensively', () => {
  assert.equal(parseChallengeFact('nope'), null);
  assert.equal(parseChallengeFact(JSON.stringify({ playerId: 'p' })), null);
  const parsed = parseChallengeFact(JSON.stringify({ playerId: ' p ', run: 0, completed: ['timber', 'timber', 'Bad Id', 7, 'iron'] }));
  assert.deepEqual({ ...parsed, completed: [...parsed.completed] }, { playerId: 'p', run: null, completed: ['timber', 'iron'] });
});
