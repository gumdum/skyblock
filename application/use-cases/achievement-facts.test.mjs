import test from 'node:test';
import assert from 'node:assert/strict';

import { createFactFeed } from './companion-facts/fact-feed.js';
import { createGenerators } from './generators/generators.js';
import { createExpeditionFacts } from './expeditions/expedition-facts.js';
import { slotCenter } from '../../domain/island-grid/archipelago-slots.js';
import {
  COMPANION_CONTRACT_REVISION, MILESTONE_FACT_ROUTE, GENERATOR_FACT_ROUTE, EXPEDITION_FACT_ROUTE,
  parseMilestoneFact, parseGeneratorFact, parseExpeditionFact,
} from '../ports/skyblock-companion-contract.js';

const memory = keyOf => {
  const map = new Map();
  return { get: key => map.get(key) ?? null, save: value => map.set(keyOf(value), value), all: () => [...map.values()] };
};
const bus = () => {
  const sent = [];
  return { sent, publish: (route, payload) => sent.push({ route, message: JSON.stringify(payload) }) };
};

test('contract 1.5.0: milestone, generator, and expedition facts parse back, and malformed ones are refused', () => {
  assert.equal(COMPANION_CONTRACT_REVISION, '1.6.0', '1.6.0 added GO_HOME; the 1.5.0 facts are unchanged');
  assert.deepEqual({ ...parseMilestoneFact(JSON.stringify({ playerId: 'p', run: 2, milestones: ['visit:desert', 'visit:desert', 'BAD ID', 7] })) },
    { playerId: 'p', run: 2, milestones: ['visit:desert'] });
  assert.equal(parseMilestoneFact(JSON.stringify({ playerId: 'p' })), null);
  assert.deepEqual({ ...parseGeneratorFact(JSON.stringify({ playerId: 'p', run: 1, event: 'ore', tier: 2 })) }, { playerId: 'p', run: 1, event: 'ore', tier: 2 });
  assert.equal(parseGeneratorFact(JSON.stringify({ playerId: 'p', event: 'exploded', tier: 2 })), null);
  assert.equal(parseGeneratorFact(JSON.stringify({ playerId: 'p', event: 'tier', tier: 0 })), null);
  assert.deepEqual({ ...parseExpeditionFact(JSON.stringify({ playerId: 'p', event: 'entered', expeditionId: 'monument' })) },
    { playerId: 'p', event: 'entered', expeditionId: 'monument' });
  assert.equal(parseExpeditionFact(JSON.stringify({ playerId: 'p', event: 'entered', expeditionId: '../x' })), null);
  assert.equal(parseExpeditionFact('nope'), null);
});

test('main publishes a milestone fact with each active player fact, and none without a run', () => {
  const sent = bus();
  const profiles = memory(profile => profile.playerId);
  profiles.save({ playerId: 'p1', name: 'Pat', state: 'active', slot: 4, mode: 'survival', runs: 3, milestones: ['visit:desert'] });
  profiles.save({ playerId: 'p2', name: 'Sam', state: 'needs_start', slot: null, mode: null, milestones: [] });
  const feed = createFactFeed({ profiles, archipelagos: { ...memory(entry => entry.slot), listUnfinished: () => [] }, companionBus: sent });
  feed.publishAll(['p1', 'p2']);
  const milestones = sent.sent.filter(event => event.route === MILESTONE_FACT_ROUTE).map(event => parseMilestoneFact(event.message));
  assert.deepEqual(milestones.map(fact => ({ ...fact })), [{ playerId: 'p1', run: 3, milestones: ['visit:desert'] }]);
});

test('generators tell companions about the first block and first ore once, and every tier', () => {
  const sent = bus();
  const state = { roll: 0.1 };
  const records = memory(record => record.playerId);
  const generators = createGenerators({
    generatorRecords: records,
    playerFacts: memory(fact => fact.playerId),
    claims: memory(fact => fact.slot),
    carried: { counts: (playerId, ids) => Object.fromEntries(ids.map(id => [id, 999])), take: () => {} },
    random: { next: () => state.roll },
    reporter: { report: () => {} },
    companionBus: sent,
  });
  generators.recordIsland({ slot: 4, ownerId: 'p', ownerName: 'Pat', retired: false });
  generators.recordPlayer({ playerId: 'p', name: 'Pat', active: true, mode: 'survival', slot: 4, run: 1 });
  const where = { position: { ...slotCenter(4), y: 64 }, dimensionId: 'minecraft:overworld' };
  const facts = () => sent.sent.filter(event => event.route === GENERATOR_FACT_ROUTE).map(event => ({ ...parseGeneratorFact(event.message) }));

  generators.formed(where);
  generators.formed(where);
  state.roll = 0.99;
  generators.formed(where);
  generators.formed(where);
  assert.deepEqual(facts().map(fact => fact.event), ['formed', 'ore']);
  generators.upgrade('p');
  assert.deepEqual(facts().at(-1), { playerId: 'p', run: 1, event: 'tier', tier: 2 });
  generators.publishTiers();
  assert.deepEqual(facts().at(-1), { playerId: 'p', run: 1, event: 'tier', tier: 2 });
  assert.equal(facts().length, 4);
});

test('expedition facts: entering, villagers home, and only the buried chest itself counts as the treasure', () => {
  const sent = bus();
  const chest = { x: 100, y: 59, z: -40 };
  const facts = createExpeditionFacts({ companionBus: sent }, { treasureAt: () => chest });
  facts.entered('p', 'shipwreck');
  facts.villagersHome('p');
  assert.equal(facts.openedChest({ playerId: 'p', position: { x: 100, y: 62, z: -40 }, dimensionId: 'minecraft:overworld' }), false);
  assert.equal(facts.openedChest({ playerId: 'p', position: { x: 100.5, y: 59, z: -39.5 }, dimensionId: 'minecraft:overworld' }), true);
  assert.equal(createExpeditionFacts({ companionBus: sent }, { treasureAt: () => null }).openedChest({ playerId: 'p', position: chest, dimensionId: 'x' }), false);
  const events = sent.sent.filter(event => event.route === EXPEDITION_FACT_ROUTE).map(event => parseExpeditionFact(event.message));
  assert.deepEqual(events.map(fact => `${fact.event}:${fact.expeditionId}`), ['entered:shipwreck', 'villager:village', 'treasure:shipwreck']);
});
