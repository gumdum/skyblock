import test from 'node:test';
import assert from 'node:assert/strict';

import { createFactFeed } from './companion-facts/fact-feed.js';
import { createIslandProtection } from './island-protection/island-protection.js';
import { createWaypoints } from './waypoints/waypoints.js';
import { createHardcoreHearts } from './hardcore-hearts/hardcore-hearts.js';
import {
  PLAYER_FACT_ROUTE, ARCHIPELAGO_FACT_ROUTE, parsePlayerFact, parseArchipelagoFact, parseHudSegment, isFromScript, HUD_SEGMENT_MAX_LENGTH,
} from '../ports/skyblock-companion-contract.js';
import { slotCenter } from '../../domain/island-grid/archipelago-slots.js';

const memory = keyOf => {
  const map = new Map();
  return { get: key => map.get(key) ?? null, save: value => map.set(keyOf(value), value), all: () => [...map.values()] };
};

test('main publishes player and archipelago facts that companions can parse back', () => {
  const sent = [];
  const profiles = memory(profile => profile.playerId);
  const archipelagos = { ...memory(archipelago => archipelago.slot), listUnfinished: () => [] };
  profiles.save({ playerId: 'p1', name: 'Pat', state: 'active', slot: 4, mode: 'hardcore', runs: 2 });
  profiles.save({ playerId: 'p2', name: 'Sam', state: 'needs_start', slot: null, mode: null });
  archipelagos.save({ slot: 4, ownerId: 'p1', ownerName: 'Pat', retired: false, seed: 1, islands: [] });
  archipelagos.save({ slot: 2, ownerId: 'old', ownerName: 'Old', retired: true, seed: 1, islands: [] });
  const feed = createFactFeed({ profiles, archipelagos, companionBus: { publish: (route, payload) => sent.push({ route, message: JSON.stringify(payload) }) } });

  feed.publishAll(['p1', 'p2', 'offline']);
  const players = sent.filter(event => event.route === PLAYER_FACT_ROUTE).map(event => parsePlayerFact(event.message));
  const islands = sent.filter(event => event.route === ARCHIPELAGO_FACT_ROUTE).map(event => parseArchipelagoFact(event.message));
  assert.deepEqual(players.map(fact => ({ ...fact })), [
    { playerId: 'p1', name: 'Pat', active: true, mode: 'hardcore', slot: 4, run: 2 },
    { playerId: 'p2', name: 'Sam', active: false, mode: null, slot: null, run: null },
  ]);
  assert.deepEqual(islands.map(fact => `${fact.slot}:${fact.ownerName}:${fact.retired}`).sort(), ['2:Old:true', '4:Pat:false']);
});

test('the contract refuses malformed facts, player-sent events, and long HUD lines', () => {
  assert.equal(parsePlayerFact('not json'), null);
  assert.equal(parseArchipelagoFact('{"slot":0}'), null);
  assert.equal(parsePlayerFact('{"playerId":"x","active":true,"slot":3,"mode":"creative"}').mode, null);
  assert.equal(parsePlayerFact('{"playerId":"x","active":true,"slot":3,"mode":"survival"}').run, null, 'facts from main before 1.1.0 have no run');
  assert.equal(isFromScript({ sourceType: 'Server' }), true);
  assert.equal(isFromScript({ sourceType: 'Entity', sourceEntity: {} }), false);
  assert.equal(isFromScript({ sourceType: 'Block', sourceBlock: {} }), false);
  assert.equal(isFromScript({ sourceType: 'NPCDialogue' }), false);
  assert.equal(parseHudSegment(JSON.stringify({ playerId: 'p', source: 's', text: 'x'.repeat(500) })).text.length, HUD_SEGMENT_MAX_LENGTH);
});

test('protection lets owners and trusted players build and stops everyone else', () => {
  const protection = createIslandProtection({ claims: memory(claim => claim.slot), trustLists: memory(list => list.ownerId) });
  protection.recordClaim({ slot: 5, ownerId: 'owner', ownerName: 'Olive', retired: false });
  const island = { ...slotCenter(5), y: 66 };
  const check = actorId => protection.check({ actorId, position: island, dimensionId: 'minecraft:overworld' });
  assert.equal(check('owner').allowed, true);
  assert.deepEqual({ allowed: check('guest').allowed, ownerName: check('guest').ownerName }, { allowed: false, ownerName: 'Olive' });
  protection.trust('owner', { playerId: 'guest', name: 'Gus' });
  assert.equal(check('guest').allowed, true);
  protection.untrust('owner', 'guest');
  assert.equal(check('guest').allowed, false);
  assert.equal(protection.check({ actorId: 'guest', position: island, dimensionId: 'minecraft:nether' }).allowed, true);
  protection.recordClaim({ slot: 5, ownerId: 'owner', ownerName: 'Olive', retired: true });
  assert.equal(check('guest').allowed, false, 'retired islands are locked');
  assert.equal(check('owner').allowed, false, 'for their old owner too');
  assert.equal(check('owner').decision, 'locked');
  assert.equal(protection.check({ actorId: 'guest', position: slotCenter(9), dimensionId: 'minecraft:overworld' }).allowed, true, 'unknown squares are open');
});

test('trust follows the owner to a fresh archipelago', () => {
  const protection = createIslandProtection({ claims: memory(claim => claim.slot), trustLists: memory(list => list.ownerId) });
  protection.trust('owner', { playerId: 'guest', name: 'Gus' });
  protection.recordClaim({ slot: 5, ownerId: 'owner', ownerName: 'Olive', retired: true });
  protection.recordClaim({ slot: 6, ownerId: 'owner', ownerName: 'Olive', retired: false });
  assert.equal(protection.check({ actorId: 'guest', position: slotCenter(6), dimensionId: 'minecraft:overworld' }).allowed, true);
  assert.equal(protection.check({ actorId: 'stranger', position: slotCenter(6), dimensionId: 'minecraft:overworld' }).allowed, false);
});

test('waypoints save, track, toggle, and read without writing', () => {
  const books = memory(book => book.playerId);
  let writes = 0;
  const waypointBooks = { get: books.get, save: book => { writes += 1; books.save(book); } };
  const waypoints = createWaypoints({ waypointBooks });
  assert.equal(waypoints.reading('p', { position: { x: 0, y: 64, z: 0 }, yaw: 0, dimension: 'minecraft:overworld' }), null);
  waypoints.save('p', { name: 'Iron', position: { x: 0, y: 64, z: 40 }, dimension: 'minecraft:overworld' });
  const before = writes;
  const reading = waypoints.reading('p', { position: { x: 0.5, y: 64, z: 0.5 }, yaw: 0, dimension: 'minecraft:overworld' });
  assert.equal(reading.waypoint.name, 'Iron');
  assert.equal(reading.arrow, '↑');
  assert.equal(writes, before, 'reading never writes');
  waypoints.setTracker('p', false);
  assert.equal(waypoints.reading('p', { position: { x: 0, y: 64, z: 0 }, yaw: 0, dimension: 'minecraft:overworld' }), null);
  assert.equal(waypoints.bookOf('p').waypoints.length, 1);
});

test('hardcore hearts follow the latest player fact', () => {
  const hearts = createHardcoreHearts({ playerFacts: memory(fact => fact.playerId) });
  const vitals = { health: 20, maxHealth: 20, poisoned: false, withered: false, absorbing: false };
  assert.equal(hearts.rowFor('p', vitals), null, 'unknown players keep vanilla hearts');
  hearts.recordPlayer({ playerId: 'p', active: true, mode: 'hardcore', slot: 3 });
  assert.ok(hearts.rowFor('p', vitals));
  hearts.recordPlayer({ playerId: 'p', active: false, mode: null, slot: null });
  assert.equal(hearts.rowFor('p', vitals), null, 'after a Hardcore death the hearts go back to normal');
});
