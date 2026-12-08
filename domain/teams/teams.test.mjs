import test from 'node:test';
import assert from 'node:assert/strict';

import {
  EntryDecision, MAX_BANS, ban, emptyIslandSettings, entryDecision, liftBansForTeam, mayBeMoved, normalizeIslandSettings, unban,
} from './island-visits.js';
import {
  Arrival, COOLDOWN_TICKS, MOVE_LIMIT, WARMUP_TICKS, WarmupState, activeWarp, arrivalOutcome, checkMayWarp, checkWarpStart, cooldownLeft, isSafeStandingSpot, mayGoHome,
  standingBlocks, startWarmup, visitList, warmupState,
} from './island-warp.js';
import { MAX_CHAT_LENGTH, chatTeam, cleanChatText } from './team-chat.js';
import { TeamRole, addMember, emptyRoster } from '../protection/team-roster.js';
import { slotCenter } from '../island-grid/archipelago-slots.js';

const claimCentre = slotCenter(3);

const roster = addMember(emptyRoster('owner', 'Olive'), { playerId: 'co', name: 'Cole', role: TeamRole.CO_OWNER });
const claim = { slot: 3, ownerId: 'owner', ownerName: 'Olive', retired: false };

test('island settings default to open with no warp and survive a round trip', () => {
  const settings = emptyIslandSettings('owner');
  assert.deepEqual({ ...settings, bans: [...settings.bans] }, { ownerId: 'owner', open: true, warp: null, bans: [] });
  const saved = normalizeIslandSettings({ ownerId: 'owner', open: false, warp: { slot: 3, x: 1, y: 64, z: 2 }, bans: [{ playerId: 'owner' }, { playerId: 'a' }, { playerId: 'a' }] });
  assert.equal(saved.bans.length, 1, 'no self-ban, no duplicates');
  assert.equal(saved.warp.yaw, 0);
  assert.deepEqual(normalizeIslandSettings(JSON.parse(JSON.stringify(saved))), saved);
  assert.equal(normalizeIslandSettings({ ownerId: 'o', warp: { slot: 0, x: 1, y: 1, z: 1 } }).warp, null);
  assert.throws(() => normalizeIslandSettings({}), { code: 'missing_owner' });
});

test('entry: the team, open islands, retired squares, and the lobby are always welcome', () => {
  const closed = normalizeIslandSettings({ ownerId: 'owner', open: false });
  assert.equal(entryDecision({ playerId: 'v', claim, roster, settings: null }), EntryDecision.WELCOME);
  assert.equal(entryDecision({ playerId: 'v', claim, roster, settings: closed }), EntryDecision.CLOSED);
  assert.equal(entryDecision({ playerId: 'co', claim, roster, settings: closed }), EntryDecision.WELCOME);
  assert.equal(entryDecision({ playerId: 'owner', claim, roster, settings: closed }), EntryDecision.WELCOME);
  assert.equal(entryDecision({ playerId: 'v', claim: { ...claim, retired: true }, roster, settings: closed }), EntryDecision.WELCOME);
  assert.equal(entryDecision({ playerId: 'v', claim: null, roster: null, settings: null }), EntryDecision.WELCOME);
  const banned = ban(emptyIslandSettings('owner'), roster, { actorId: 'co', playerId: 'v', name: 'Vic' });
  assert.equal(entryDecision({ playerId: 'v', claim, roster, settings: banned }), EntryDecision.BANNED);
});

test('only Survival players standing on the ground are ever moved', () => {
  assert.equal(mayBeMoved({ mode: 'survival', onGround: true, exempt: false }), true);
  assert.equal(mayBeMoved({ mode: null, onGround: true, exempt: false }), true, 'a player without an island');
  assert.equal(mayBeMoved({ mode: 'hardcore', onGround: true, exempt: false }), false);
  assert.equal(mayBeMoved({ mode: 'survival', onGround: false, exempt: false }), false);
  assert.equal(mayBeMoved({ mode: 'survival', onGround: true, exempt: true }), false);
  assert.equal(arrivalOutcome({ floor: 'solid', feet: null, head: 'air' }), Arrival.WAIT);
  assert.equal(arrivalOutcome({ floor: 'solid', feet: 'air', head: 'air' }), Arrival.SAFE);
  assert.equal(arrivalOutcome({ floor: 'air', feet: 'air', head: 'air' }), Arrival.UNSAFE);
});

test('bans: managers only, visitors only, a cap, and lifted when the player joins the team', () => {
  let settings = emptyIslandSettings('owner');
  const member = addMember(roster, { playerId: 'm', name: 'Mo', role: TeamRole.MEMBER });
  assert.throws(() => ban(settings, member, { actorId: 'm', playerId: 'v', name: 'Vic' }), { code: 'not_allowed' });
  assert.throws(() => ban(settings, member, { actorId: 'owner', playerId: 'm', name: 'Mo' }), { code: 'on_team' });
  for (let index = 0; index < MAX_BANS; index += 1) {
    settings = ban(settings, roster, { actorId: 'owner', playerId: `v${index}`, name: `V${index}` });
  }
  assert.throws(() => ban(settings, roster, { actorId: 'owner', playerId: 'late', name: 'Late' }), { code: 'ban_list_full' });
  assert.throws(() => ban(settings, roster, { actorId: 'owner', playerId: 'v0', name: 'V0' }), { code: 'already_banned' });
  settings = unban(settings, roster, { actorId: 'co', playerId: 'v0' });
  assert.throws(() => unban(settings, roster, { actorId: 'co', playerId: 'v0' }), { code: 'not_banned' });
  const joined = addMember(roster, { playerId: 'v1', name: 'V1', role: TeamRole.MEMBER });
  assert.equal(liftBansForTeam(settings, joined).bans.some(entry => entry.playerId === 'v1'), false);
  assert.equal(liftBansForTeam(settings, roster), settings, 'unchanged when nobody joined');
});

test('standing spots: floor, feet, and head blocks on full blocks and slabs', () => {
  assert.deepEqual(standingBlocks({ x: 10.5, y: 64, z: -3.2 }), { floor: { x: 10, y: 63, z: -4 }, feet: { x: 10, y: 64, z: -4 }, head: { x: 10, y: 65, z: -4 } });
  assert.equal(standingBlocks({ x: 0, y: 64.000001, z: 0 }).floor.y, 63, 'float noise on a full block');
  assert.equal(standingBlocks({ x: 0, y: 64.5, z: 0 }).floor.y, 64, 'a slab is the floor');
  assert.equal(isSafeStandingSpot({ floor: 'solid', feet: 'air', head: 'air' }), true);
  assert.equal(isSafeStandingSpot({ floor: 'liquid', feet: 'air', head: 'air' }), false);
  assert.equal(isSafeStandingSpot({ floor: 'solid', feet: 'liquid', head: 'air' }), false);
  assert.equal(isSafeStandingSpot({ floor: null, feet: 'air', head: 'air' }), false, 'unloaded is not safe');
});

test('warps belong to the archipelago they were set on, and only Survival islanders use them', () => {
  const settings = normalizeIslandSettings({ ownerId: 'owner', warp: { slot: 3, x: 1, y: 64, z: 1 } });
  assert.ok(activeWarp(settings, claim));
  assert.equal(activeWarp(settings, { ...claim, slot: 4 }), null);
  assert.equal(activeWarp(settings, { ...claim, retired: true }), null);
  assert.doesNotThrow(() => checkMayWarp({ active: true, mode: 'survival' }));
  assert.throws(() => checkMayWarp({ active: true, mode: 'hardcore' }), { code: 'hardcore_no_warp' });
  assert.throws(() => checkMayWarp(null), { code: 'no_island' });
  const other = { claim: { slot: 5, ownerId: 'b', ownerName: 'Bea', retired: false }, roster: emptyRoster('b'), settings: normalizeIslandSettings({ ownerId: 'b', warp: { slot: 5, x: 0, y: 64, z: 0 } }) };
  const mine = { claim, roster, settings };
  const list = visitList({ viewerId: 'v', islands: [mine, other], isOnline: id => id === 'b' });
  assert.deepEqual(list.map(entry => entry.ownerName), ['Bea', 'Olive'], 'online owners first');
  // A player on two teams sees both islands, even one whose owner has not set a warp yet.
  const both = { slot: 6, ownerId: 'c', ownerName: 'Cara', retired: false };
  const teamOfB = { ...other, roster: { ...emptyRoster('b'), members: [{ playerId: 'v', name: 'Vic', role: 'member' }] } };
  const teamOfC = { claim: both, roster: { ...emptyRoster('c'), members: [{ playerId: 'v', name: 'Vic', role: 'member' }] }, settings: normalizeIslandSettings({ ownerId: 'c' }) };
  const two = visitList({ viewerId: 'v', islands: [teamOfB, teamOfC], isOnline: () => false });
  assert.deepEqual(two.map(entry => `${entry.ownerName}:${entry.team}:${entry.warp ? 'warp' : 'none'}`), ['Bea:true:warp', 'Cara:true:none']);
  assert.deepEqual(visitList({ viewerId: 'x', islands: [teamOfC], isOnline: () => false }), [], 'no warp and not on the team: not listed');
  const banned = { ...teamOfC, settings: normalizeIslandSettings({ ownerId: 'c', bans: [{ playerId: 'v', name: 'Vic' }] }) };
  assert.deepEqual(visitList({ viewerId: 'v', islands: [banned], isOnline: () => false }), [], 'a ban keeps it off the list');
});

test('warm-up: stand still for WARMUP_TICKS; moving cancels; a cooldown follows', () => {
  const warmup = startWarmup({ ownerId: 'owner', position: { x: 0, y: 64, z: 0 }, now: 100 });
  assert.equal(warmupState(warmup, { x: 0.2, y: 64, z: 0 }, 100 + WARMUP_TICKS - 1), WarmupState.WAITING);
  assert.equal(warmupState(warmup, { x: 0, y: 64, z: 0 }, 100 + WARMUP_TICKS), WarmupState.READY);
  assert.equal(warmupState(warmup, { x: MOVE_LIMIT + 0.1, y: 64, z: 0 }, 101), WarmupState.MOVED);
  assert.equal(cooldownLeft(undefined, 50), 0);
  assert.equal(cooldownLeft(100, 100 + COOLDOWN_TICKS - 20), 20);
  assert.equal(cooldownLeft(100, 100 + COOLDOWN_TICKS), 0);
});

test('team chat strips formatting and line breaks and keeps messages short', () => {
  assert.equal(cleanChatText('§l§cHi\nthere\t§'), 'Hi there');
  assert.equal(cleanChatText('x'.repeat(500)).length, MAX_CHAT_LENGTH);
  assert.throws(() => cleanChatText('  §r  '), { code: 'empty_message' });
  assert.throws(() => chatTeam([roster], 'stranger', null), { code: 'no_team' });
  assert.equal(chatTeam([roster], 'owner', null).ownerId, 'owner');
  assert.equal(chatTeam([roster], 'co', 'missing').ownerId, 'owner', 'a stale choice falls back');
});

test('My Island is for Survival islanders, and warps leave only from an archipelago still in play', () => {
  assert.equal(mayGoHome({ active: true, mode: 'survival' }), true);
  assert.equal(mayGoHome({ active: true, mode: 'hardcore' }), false);
  assert.equal(mayGoHome({ active: false, mode: 'survival' }), false);
  assert.equal(mayGoHome(null), false);
  const onIsland = { x: claimCentre.x + 3, y: 70, z: claimCentre.z - 2 };
  assert.doesNotThrow(() => checkWarpStart({ position: onIsland, dimensionId: 'minecraft:overworld', claim }));
  assert.doesNotThrow(() => checkWarpStart({ position: { x: 0, y: 64, z: -48 }, dimensionId: 'minecraft:overworld', claim: null }), 'Expedition Island');
  for (const [why, input] of [
    ['lobby', { position: { x: 0.5, y: 64, z: 0.5 }, dimensionId: 'minecraft:overworld', claim: null }],
    ['the bridge to Expedition Island', { position: { x: 0, y: 64, z: -20 }, dimensionId: 'minecraft:overworld', claim: null }],
    ['an expedition copy', { position: { x: 1608, y: 64, z: -199928 }, dimensionId: 'minecraft:overworld', claim: null }],
    ['unclaimed square', { position: onIsland, dimensionId: 'minecraft:overworld', claim: null }],
    ['retired', { position: onIsland, dimensionId: 'minecraft:overworld', claim: { ...claim, retired: true } }],
    ['claim of another square', { position: onIsland, dimensionId: 'minecraft:overworld', claim: { ...claim, slot: 4 } }],
    ['nether', { position: onIsland, dimensionId: 'minecraft:nether', claim }],
  ]) {
    assert.throws(() => checkWarpStart(input), { code: 'warp_not_from_island' }, why);
  }
});
