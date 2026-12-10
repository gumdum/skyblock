import test from 'node:test';
import assert from 'node:assert/strict';

import { createFactFeed } from './companion-facts/fact-feed.js';
import { createIslandProtection } from './island-protection/island-protection.js';
import { createIslandVisits } from './teams/island-visits.js';
import { TripStep, createWarpTrips } from './teams/warp-trips.js';
import { COOLDOWN_TICKS, WARMUP_TICKS } from '../../domain/teams/island-warp.js';
import { createWaypoints } from './waypoints/waypoints.js';
import { createHardcoreHearts } from './hardcore-hearts/hardcore-hearts.js';
import {
  PLAYER_FACT_ROUTE, ARCHIPELAGO_FACT_ROUTE, TEAM_FACT_ROUTE, parsePlayerFact, parseArchipelagoFact, parseTeamFact, parseHudSegment, isFromScript,
  HUD_SEGMENT_MAX_LENGTH,
} from '../ports/skyblock-companion-contract.js';
import { slotCenter } from '../../domain/island-grid/archipelago-slots.js';
import { parseArchipelagoHome } from '../ports/home-pad-fact.js';
import { createArchipelago, markBuilt, retire, withPad } from '../../domain/ownership/archipelago.js';
import { padUnder } from '../../domain/islands/home-pad.js';
import { homeSpawnOf } from '../services/archipelago-geometry.js';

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

test('archipelago facts name the home pad once the home island is built, for warps', () => {
  const sent = [];
  const archipelagos = { ...memory(archipelago => archipelago.slot), listUnfinished: () => [] };
  const building = createArchipelago({ slot: 4, ownerId: 'p1', ownerName: 'Pat', seed: 11, createdDay: 0 });
  const built = markBuilt(createArchipelago({ slot: 5, ownerId: 'p2', ownerName: 'Sam', seed: 12, createdDay: 0 }), 'home');
  const moved = withPad(markBuilt(createArchipelago({ slot: 6, ownerId: 'p3', ownerName: 'Kim', seed: 13, createdDay: 0 }), 'home'), { x: 1, y: 2, z: 3 });
  for (const archipelago of [building, built, moved, retire(markBuilt(createArchipelago({ slot: 7, ownerId: 'p4', ownerName: 'Lee', seed: 14, createdDay: 0 }), 'home'))]) {
    archipelagos.save(archipelago);
  }
  const feed = createFactFeed({ profiles: memory(profile => profile.playerId), archipelagos, companionBus: { publish: (route, message) => sent.push(JSON.stringify(message)) } });
  feed.publishAll([]);
  const homes = Object.fromEntries(sent.map(message => [JSON.parse(message).slot, parseArchipelagoHome(message)]));
  assert.equal(homes[4], null, 'still being built');
  assert.deepEqual(homes[5], padUnder(homeSpawnOf(built)), 'under the planned spawn');
  assert.deepEqual(homes[6], { x: 1, y: 2, z: 3 }, 'where it was placed');
  assert.equal(homes[7], null, 'retired');
  assert.equal(parseArchipelagoFact(sent[1]).slot, 5, 'older companions read the fact as before');
  assert.equal(parseArchipelagoHome('{"slot":5,"home":{"x":1.5,"y":2,"z":3}}'), null);
  assert.equal(parseArchipelagoHome('nope'), null);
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

function protectionWithBus() {
  const sent = [];
  const protection = createIslandProtection({
    claims: memory(claim => claim.slot),
    rosters: memory(roster => roster.ownerId),
    companionBus: { publish: (route, payload) => sent.push({ route, message: JSON.stringify(payload) }) },
  });
  return { protection, sent };
}

test('protection lets owners and their team build and stops everyone else', () => {
  const { protection, sent } = protectionWithBus();
  protection.recordClaim({ slot: 5, ownerId: 'owner', ownerName: 'Olive', retired: false });
  const island = { ...slotCenter(5), y: 66 };
  const check = actorId => protection.check({ actorId, position: island, dimensionId: 'minecraft:overworld' });
  assert.equal(check('owner').allowed, true);
  assert.deepEqual({ allowed: check('guest').allowed, ownerName: check('guest').ownerName }, { allowed: false, ownerName: 'Olive' });
  protection.invite({ actorId: 'owner', ownerId: 'owner', playerId: 'guest', name: 'Gus', role: 'member', now: 0 });
  assert.equal(check('guest').allowed, false, 'an invite alone gives no access');
  assert.equal(protection.invitesFor('guest', 1).length, 1);
  protection.accept({ playerId: 'guest', ownerId: 'owner', now: 1 });
  assert.equal(check('guest').allowed, true);
  const fact = parseTeamFact(sent.filter(event => event.route === TEAM_FACT_ROUTE).at(-1).message);
  assert.deepEqual(JSON.parse(JSON.stringify(fact)), { ownerId: 'owner', ownerName: 'Olive', members: [{ playerId: 'guest', name: 'Gus', role: 'member' }] });
  protection.remove({ actorId: 'guest', ownerId: 'owner', playerId: 'guest' });
  assert.equal(check('guest').allowed, false, 'after leaving');
  assert.deepEqual(parseTeamFact(sent.at(-1).message).members, [], 'an emptied team is published too');
  assert.equal(protection.check({ actorId: 'guest', position: island, dimensionId: 'minecraft:nether' }).allowed, true);
  protection.recordClaim({ slot: 5, ownerId: 'owner', ownerName: 'Olive', retired: true });
  assert.equal(check('guest').allowed, false, 'retired islands are locked');
  assert.equal(check('owner').allowed, false, 'for their old owner too');
  assert.equal(check('owner').decision, 'locked');
  assert.equal(protection.check({ actorId: 'guest', position: slotCenter(9), dimensionId: 'minecraft:overworld' }).allowed, true, 'unknown squares are open');
});

test('the team follows the owner to a fresh archipelago, and invites can be declined or dropped', () => {
  const { protection, sent } = protectionWithBus();
  protection.invite({ actorId: 'owner', ownerId: 'owner', playerId: 'guest', name: 'Gus', role: 'co_owner', now: 0 });
  protection.accept({ playerId: 'guest', ownerId: 'owner', now: 1 });
  protection.recordClaim({ slot: 5, ownerId: 'owner', ownerName: 'Olive', retired: true });
  protection.recordClaim({ slot: 6, ownerId: 'owner', ownerName: 'Olive', retired: false });
  assert.equal(protection.check({ actorId: 'guest', position: slotCenter(6), dimensionId: 'minecraft:overworld' }).allowed, true);
  assert.equal(protection.check({ actorId: 'stranger', position: slotCenter(6), dimensionId: 'minecraft:overworld' }).allowed, false);
  protection.invite({ actorId: 'guest', ownerId: 'owner', playerId: 'kim', name: 'Kim', role: 'member', now: 2 });
  protection.decline({ playerId: 'kim', ownerId: 'owner' });
  assert.throws(() => protection.accept({ playerId: 'kim', ownerId: 'owner', now: 3 }), { code: 'no_invite' });
  protection.invite({ actorId: 'guest', ownerId: 'owner', playerId: 'kim', name: 'Kim', role: 'member', now: 4 });
  protection.dropInvitesOf('guest');
  assert.equal(protection.invitesFor('kim', 5).length, 0, 'the inviter left the server');
  assert.deepEqual(protection.teamsOf('guest').map(roster => roster.ownerId), ['owner']);
  sent.length = 0;
  protection.publishAll();
  assert.equal(sent.length, 1, 'only teams with someone on them are republished');
  assert.equal(parseTeamFact(sent[0].message).ownerName, 'Olive');
});

test('team facts refuse bad members and player-sent copies', () => {
  assert.equal(parseTeamFact('nope'), null);
  assert.equal(parseTeamFact('{"ownerId":"o"}'), null);
  const fact = parseTeamFact(JSON.stringify({ ownerId: 'o', members: [{ playerId: 'o', role: 'member' }, { playerId: 'a', role: 'owner' }, { playerId: 'b', name: 'Bo', role: 'co_owner' }] }));
  assert.deepEqual(fact.members.map(member => member.playerId), ['b']);
});

test('protection 0.1.x trust lists stay members on a fresh archipelago', () => {
  const rosters = memory(roster => roster.ownerId);
  rosters.save({ ownerId: 'owner', trusted: [{ playerId: 'guest', name: 'Gus' }] });
  const protection = createIslandProtection({ claims: memory(claim => claim.slot), rosters, companionBus: { publish() {} } });
  protection.recordClaim({ slot: 5, ownerId: 'owner', ownerName: 'Olive', retired: true });
  protection.recordClaim({ slot: 6, ownerId: 'owner', ownerName: 'Olive', retired: false });
  assert.equal(protection.check({ actorId: 'guest', position: slotCenter(6), dimensionId: 'minecraft:overworld' }).allowed, true);
  assert.equal(protection.check({ actorId: 'stranger', position: slotCenter(6), dimensionId: 'minecraft:overworld' }).allowed, false);
});

function visitsFixture() {
  const visits = createIslandVisits({
    claims: memory(claim => claim.slot),
    rosters: memory(roster => roster.ownerId),
    playerFacts: memory(fact => fact.playerId),
    islandSettings: memory(settings => settings.ownerId),
    chatChoices: memory(choice => choice.playerId),
  });
  visits.recordClaim({ slot: 4, ownerId: 'owner', ownerName: 'Olive', retired: false });
  visits.recordClaim({ slot: 7, ownerId: 'guest', ownerName: 'Gus', retired: false });
  visits.recordPlayer({ playerId: 'guest', active: true, mode: 'survival', slot: 7 });
  visits.recordPlayer({ playerId: 'hard', active: true, mode: 'hardcore', slot: 8 });
  visits.recordTeam({ ownerId: 'owner', ownerName: 'Olive', members: [{ playerId: 'co', name: 'Cole', role: 'co_owner' }] });
  return visits;
}
test('visits: the team is told once when its owner\'s islands retire, never for replayed facts', () => {
  const visits = visitsFixture();
  assert.deepEqual(visits.recordClaim({ slot: 4, ownerId: 'owner', ownerName: 'Olive', retired: true }), ['co']);
  assert.deepEqual(visits.recordClaim({ slot: 4, ownerId: 'owner', ownerName: 'Olive', retired: true }), [], 'only once');
  assert.deepEqual(visits.recordClaim({ slot: 12, ownerId: 'x', ownerName: 'X', retired: true }), [], 'a fact replayed at startup');
  assert.deepEqual(visits.recordClaim({ slot: 7, ownerId: 'guest', ownerName: 'Gus', retired: false }), []);
});

const OVERWORLD = 'minecraft:overworld';
const at = (slot, extra = {}) => ({ ...slotCenter(slot), y: 66, ...extra });
const standing = (playerId, slot, extra = {}) => ({ playerId, name: playerId, position: at(slot), dimensionId: 'minecraft:overworld', onGround: true, exempt: false, ...extra });
// Olive's home island is built: main's fact now names its home pad, where every warp lands.
const PAD_4 = { x: slotCenter(4).x, y: 64, z: slotCenter(4).z };
const homeBuilt = visits => visits.recordClaim({ slot: 4, ownerId: 'owner', ownerName: 'Olive', retired: false, home: PAD_4 });

test('visits: every built island warps to its home pad, listed for Survival visitors', () => {
  const visits = visitsFixture();
  assert.equal(visits.visitList('guest', () => false).length, 0, 'home island still being built');
  assert.throws(() => visits.warpTo({ playerId: 'guest', ownerId: 'owner' }), { code: 'warp_gone' });
  assert.equal('setWarp' in visits, false, 'Set Warp is gone');
  homeBuilt(visits);
  assert.deepEqual(visits.visitList('guest', id => id === 'owner').map(entry => `${entry.ownerName}:${entry.online}`), ['Olive:true']);
  assert.deepEqual(visits.warpTo({ playerId: 'guest', ownerId: 'owner' }), { slot: 4, pad: PAD_4 });
  assert.deepEqual(visits.islandView('owner').warp, { slot: 4, pad: PAD_4 });
  assert.throws(() => visits.warpTo({ playerId: 'hard', ownerId: 'owner' }), { code: 'hardcore_no_warp' });
  assert.throws(() => visits.warpTo({ playerId: 'nobody', ownerId: 'owner' }), { code: 'no_island' });
  assert.deepEqual(visits.visitList('owner', () => true), [], 'your own island is not listed');
  visits.recordClaim({ slot: 4, ownerId: 'owner', ownerName: 'Olive', retired: true, home: null });
  assert.deepEqual(visits.visitList('guest', () => true), [], 'a retired archipelago takes its warp with it');
});

test('visits: closed islands and bans keep visitors out, and joining the team lifts a ban', () => {
  const visits = visitsFixture();
  homeBuilt(visits);
  assert.deepEqual(visits.visitorsOn('owner', [standing('guest', 4), standing('co', 4), standing('owner', 4)]).map(entry => entry.playerId), ['guest']);
  assert.deepEqual(visits.unwelcome([standing('guest', 4)]), []);
  assert.throws(() => visits.setOpen({ actorId: 'co', ownerId: 'owner', open: false }), { code: 'not_allowed' });
  visits.setOpen({ actorId: 'owner', ownerId: 'owner', open: false });
  assert.deepEqual(visits.unwelcome([standing('guest', 4), standing('co', 4)]).map(entry => `${entry.playerId}:${entry.decision}`), ['guest:closed']);
  assert.deepEqual(visits.visitList('guest', () => true), []);
  assert.equal(visits.visitList('co', () => true).length, 1, 'the team still sees a closed island');
  visits.setOpen({ actorId: 'owner', ownerId: 'owner', open: true });
  assert.throws(() => visits.ban({ actorId: 'co', ownerId: 'owner', playerId: 'co', name: 'Cole' }), { code: 'on_team' });
  assert.deepEqual(visits.kick({ actorId: 'co', ownerId: 'owner', playerId: 'guest', name: 'Gus', presence: [standing('guest', 4)] }), { x: 0.5, y: 64, z: 0.5 });
  assert.throws(() => visits.kick({ actorId: 'co', ownerId: 'owner', playerId: 'guest', name: 'Gus', presence: [standing('guest', 7)] }), { code: 'not_visiting' }, 'they already left');
  assert.throws(() => visits.kick({ actorId: 'co', ownerId: 'owner', playerId: 'guest', name: 'Gus', presence: [standing('guest', 4, { onGround: false })] }), { code: 'cannot_move' }, 'not mid-fall');
  assert.throws(() => visits.kick({ actorId: 'co', ownerId: 'owner', playerId: 'hard', name: 'Hal', presence: [standing('hard', 4)] }), { code: 'cannot_move' }, 'Hardcore players walk');
  assert.throws(() => visits.kick({ actorId: 'guest', ownerId: 'owner', playerId: 'x', name: 'X', presence: [] }), { code: 'not_allowed' });
  visits.ban({ actorId: 'co', ownerId: 'owner', playerId: 'guest', name: 'Gus' });
  assert.deepEqual(visits.unwelcome([standing('guest', 4)]).map(entry => entry.decision), ['banned']);
  assert.deepEqual(visits.unwelcome([standing('guest', 4, { onGround: false })]), [], 'falling players are not rescued');
  assert.deepEqual(visits.unwelcome([standing('guest', 4, { exempt: true })]), [], 'Creative and Spectator are left alone');
  visits.ban({ actorId: 'owner', ownerId: 'owner', playerId: 'hard', name: 'Hal' });
  assert.deepEqual(visits.unwelcome([standing('hard', 4)]), [], 'Hardcore players are never moved');
  assert.deepEqual(visits.visitList('guest', () => true), []);
  assert.deepEqual(visits.unwelcome([standing('guest', 7)]), [], 'their own island is fine');
  visits.recordTeam({ ownerId: 'owner', ownerName: 'Olive', members: [{ playerId: 'co', name: 'Cole', role: 'co_owner' }, { playerId: 'guest', name: 'Gus', role: 'member' }] });
  assert.deepEqual(visits.islandView('owner').settings.bans.map(entry => entry.playerId), ['hard'], 'only the new teammate is unbanned');
  assert.deepEqual(visits.unwelcome([standing('guest', 4)]), []);
});

test('warp trips: cooldown, warm-up, and cancelling', () => {
  const visits = visitsFixture();
  const trips = createWarpTrips({ visits });
  const here = at(7); // on Gus's own island: warps leave from an island
  assert.throws(() => trips.request({ playerId: 'guest', ownerId: 'owner', position: here, dimensionId: OVERWORLD, now: 0 }), { code: 'warp_gone' }, 'no home pad yet');
  homeBuilt(visits);
  trips.request({ playerId: 'guest', ownerId: 'owner', position: here, dimensionId: OVERWORLD, now: 0 });
  assert.deepEqual(trips.advance(() => here, WARMUP_TICKS - 1), []);
  const [go] = trips.advance(() => here, WARMUP_TICKS);
  assert.equal(go.step, TripStep.GO);
  assert.equal(go.warp.slot, 4);
  assert.throws(() => trips.request({ playerId: 'guest', ownerId: 'owner', position: here, dimensionId: OVERWORLD, now: WARMUP_TICKS + 1 }), { code: 'warp_cooldown' });
  trips.request({ playerId: 'guest', ownerId: 'owner', position: here, dimensionId: OVERWORLD, now: WARMUP_TICKS + COOLDOWN_TICKS });
  assert.equal(trips.advance(() => ({ x: 3, y: 64, z: 0 }), WARMUP_TICKS + COOLDOWN_TICKS + 1)[0].step, TripStep.MOVED);
  trips.request({ playerId: 'guest', ownerId: 'owner', position: here, dimensionId: OVERWORLD, now: 1000 });
  assert.equal(trips.cancelTo('guest', 'owner'), true);
  assert.deepEqual(trips.advance(() => here, 2000), []);
  trips.request({ playerId: 'guest', ownerId: 'owner', position: here, dimensionId: OVERWORLD, now: 3000 });
  visits.setOpen({ actorId: 'owner', ownerId: 'owner', open: false });
  assert.equal(trips.advance(() => here, 3000 + WARMUP_TICKS)[0].step, TripStep.GONE, 'closed during the warm-up');
  visits.setOpen({ actorId: 'owner', ownerId: 'owner', open: true });
  trips.request({ playerId: 'guest', ownerId: 'owner', position: here, dimensionId: OVERWORLD, now: 4000 });
  assert.deepEqual(trips.advance(() => null, 4001), [], 'a player who left is forgotten');
});

test('warp trips: warps leave from an island or Expedition Island, never from the lobby, an expedition, or another dimension', () => {
  // Gumdum, 2026-12-07: a warp to Drizzle's island from an expedition left no way back.
  const visits = visitsFixture();
  const trips = createWarpTrips({ visits });
  homeBuilt(visits);
  visits.recordClaim({ slot: 9, ownerId: 'other', ownerName: 'Ola', retired: false });
  visits.recordClaim({ slot: 11, ownerId: 'gone', ownerName: 'Gil', retired: true });
  const refused = (position, dimensionId, why) => assert.throws(
    () => trips.request({ playerId: 'guest', ownerId: 'owner', position, dimensionId, now: 0 }), { code: 'warp_not_from_island' }, why);
  refused({ x: 0.5, y: 64, z: 0.5 }, OVERWORLD, 'the lobby');
  // Gumdum, 2026-12-07 (choice A): Expedition Island again, so Return comes back to it.
  const expeditionIsland = { x: 0.5, y: 64, z: -48.5 };
  assert.doesNotThrow(() => trips.request({ playerId: 'guest', ownerId: 'owner', position: expeditionIsland, dimensionId: OVERWORLD, now: 0 }), 'Expedition Island');
  trips.cancel('guest');
  trips.left('guest', { position: expeditionIsland, dimensionId: OVERWORLD, yaw: 0, destinationSlot: 4 });
  assert.equal(trips.hasReturn('guest'), true);
  assert.doesNotThrow(() => trips.requestReturn({ playerId: 'guest', position: at(4), now: 10000 }), 'Return to Expedition Island is allowed');
  trips.cancel('guest');
  refused({ x: 72, y: 64, z: -199928 }, OVERWORLD, 'an expedition copy, in a square nobody holds');
  refused(at(11), OVERWORLD, 'a retired archipelago');
  refused(at(7), 'minecraft:nether', 'another dimension');
  refused(at(7), undefined, 'an unknown dimension');
  assert.doesNotThrow(() => trips.request({ playerId: 'guest', ownerId: 'owner', position: at(9), dimensionId: OVERWORLD, now: 0 }), 'from someone else\'s island');
  trips.cancel('guest');
  trips.request({ playerId: 'guest', ownerId: 'owner', position: at(7), dimensionId: OVERWORLD, now: 0 });
  assert.equal(trips.advance(() => at(7), WARMUP_TICKS)[0].step, TripStep.GO, 'from your own island');
  // A refused start never begins a warm-up.
  assert.throws(() => trips.request({ playerId: 'hard', ownerId: 'owner', position: at(8), dimensionId: OVERWORLD, now: 0 }), { code: 'hardcore_no_warp' });
});

test('visits: Return takes a player back to where their last warp left from', () => {
  const visits = visitsFixture();
  const trips = createWarpTrips({ visits });
  const home = at(7, { x: slotCenter(7).x + 3.25 });
  homeBuilt(visits);
  assert.equal(trips.hasReturn('guest'), false);
  assert.throws(() => trips.requestReturn({ playerId: 'guest', position: home, now: 0 }), { code: 'no_return' });
  trips.request({ playerId: 'guest', ownerId: 'owner', position: home, dimensionId: OVERWORLD, now: 0 });
  const [go] = trips.advance(() => home, WARMUP_TICKS);
  assert.equal(go.step, TripStep.GO);
  trips.left('guest', { position: home, dimensionId: 'minecraft:overworld', yaw: 90 });
  assert.equal(trips.hasReturn('guest'), true);
  const there = at(4);
  assert.throws(() => trips.requestReturn({ playerId: 'guest', position: there, now: WARMUP_TICKS + 1 }), { code: 'warp_cooldown' }, 'same cooldown as a warp');
  const later = WARMUP_TICKS + COOLDOWN_TICKS;
  trips.requestReturn({ playerId: 'guest', position: there, now: later });
  assert.equal(trips.advance(() => ({ ...there, x: there.x + 2 }), later + 1)[0].step, TripStep.MOVED, 'stand still, as for a warp');
  trips.requestReturn({ playerId: 'guest', position: there, now: later + 2 });
  const [back] = trips.advance(() => there, later + 2 + WARMUP_TICKS);
  assert.equal(back.step, TripStep.RETURN);
  assert.deepEqual({ ...back.warp }, { slot: 7, x: home.x, y: home.y, z: home.z, yaw: 90 });
  assert.equal(trips.hasReturn('guest'), false, 'used up');

  // From someone else's island that has since closed or banned the player: no way back there.
  visits.recordClaim({ slot: 9, ownerId: 'other', ownerName: 'Ola', retired: false });
  visits.recordTeam({ ownerId: 'other', ownerName: 'Ola', members: [] });
  trips.left('guest', { position: at(9), dimensionId: 'minecraft:overworld', yaw: 0 });
  visits.setOpen({ actorId: 'other', ownerId: 'other', open: false });
  assert.throws(() => trips.requestReturn({ playerId: 'guest', position: there, now: 10000 }), { code: 'return_closed' });
  visits.recordClaim({ slot: 9, ownerId: 'other', ownerName: 'Ola', retired: true });
  assert.throws(() => trips.requestReturn({ playerId: 'guest', position: there, now: 10000 }), { code: 'return_gone' });
  // The lobby is always there to go back to; Hardcore islanders have no warps at all.
  trips.left('guest', { position: { x: 0.5, y: 64, z: 0.5 }, dimensionId: 'minecraft:overworld', yaw: 0 });
  trips.requestReturn({ playerId: 'guest', position: there, now: 10000 });
  assert.equal(trips.advance(() => there, 10000 + WARMUP_TICKS)[0].warp.slot, 0);
  trips.left('hard', { position: home, dimensionId: 'minecraft:overworld', yaw: 0 });
  assert.throws(() => trips.requestReturn({ playerId: 'hard', position: there, now: 10000 }), { code: 'hardcore_no_warp' });
  trips.left('guest', { position: home, dimensionId: 'minecraft:the_end', yaw: 0 });
  assert.equal(trips.hasReturn('guest'), false, 'only overworld spots are kept');

  // Warping again while on the island you warped to keeps the spot from before the first warp.
  trips.left('guest', { position: home, dimensionId: 'minecraft:overworld', yaw: 0, destinationSlot: 4 });
  trips.left('guest', { position: there, dimensionId: 'minecraft:overworld', yaw: 0, destinationSlot: 4 });
  trips.requestReturn({ playerId: 'guest', position: there, now: 20000 });
  assert.equal(trips.advance(() => there, 20000 + WARMUP_TICKS)[0].warp.slot, 7, 'back home, not to the island warped to twice');
  // From that island on to another one, Return goes back to the first island.
  trips.left('guest', { position: there, dimensionId: 'minecraft:overworld', yaw: 0, destinationSlot: 9 });
  trips.requestReturn({ playerId: 'guest', position: at(9), now: 30000 });
  assert.equal(trips.advance(() => at(9), 30000 + WARMUP_TICKS)[0].warp.slot, 4, 'back to the island left from');
});

test('visits: team chat goes to the chosen team and is cleaned', () => {
  const visits = visitsFixture();
  assert.throws(() => visits.prepareChat({ playerId: 'guest', senderName: 'Gus', text: 'hi' }), { code: 'no_team' });
  visits.recordTeam({ ownerId: 'guest', ownerName: 'Gus', members: [{ playerId: 'co', name: 'Cole', role: 'member' }] });
  const chat = visits.prepareChat({ playerId: 'co', senderName: 'Cole', text: '§chello\nteam  ' });
  assert.deepEqual(chat.recipients, ['owner', 'co'], 'a player on two teams starts with the first one');
  assert.equal(chat.line.replace(/§./g, ''), "[Olive's Team] Cole: hello team");
  visits.chooseChatTeam('co', 'guest');
  assert.deepEqual(visits.prepareChat({ playerId: 'co', senderName: 'Cole', text: 'hi' }).recipients, ['guest', 'co']);
  assert.deepEqual(visits.prepareChat({ playerId: 'guest', senderName: 'Gus', text: 'hi' }).recipients, ['guest', 'co'], 'owners talk to their own team');
  assert.throws(() => visits.chooseChatTeam('guest', 'owner'), { code: 'not_member' });
  assert.throws(() => visits.prepareChat({ playerId: 'co', senderName: 'Cole', text: '  §r ' }), { code: 'empty_message' });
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
