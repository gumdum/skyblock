import test from 'node:test';
import assert from 'node:assert/strict';

import { claimSlotAt, decideAlteration, ClaimDecision, isAllowed } from './island-claims.js';
import {
  MAX_TEAM, TeamRole, addMember, checkInvite, emptyRoster, mayManage, memberIds, normalizeRoster, removeMember, roleOf, setRole, teamsOf,
  withOwnerName,
} from './team-roster.js';
import { INVITE_TICKS, acceptInvite, createInvite, isExpired } from './team-invites.js';
import { slotCenter } from '../island-grid/archipelago-slots.js';

test('claims cover the overworld slot squares but never the lobby, the Nether, or the End', () => {
  const centre = slotCenter(3);
  assert.equal(claimSlotAt({ x: centre.x + 200, y: 70, z: centre.z - 150 }, 'minecraft:overworld'), 3);
  assert.equal(claimSlotAt({ x: 2, y: 64, z: 2 }, 'minecraft:overworld'), null);
  assert.equal(claimSlotAt(centre, 'minecraft:nether'), null);
  assert.equal(claimSlotAt(centre, 'minecraft:the_end'), null);
});

test('only the owner and trusted players may alter a live claim', () => {
  const claim = { ownerId: 'owner', retired: false };
  assert.equal(decideAlteration({ actorId: 'owner', claim }), ClaimDecision.OWNER);
  assert.equal(decideAlteration({ actorId: 'friend', claim, trustedIds: ['friend'] }), ClaimDecision.TRUSTED);
  assert.equal(decideAlteration({ actorId: 'stranger', claim, trustedIds: ['friend'] }), ClaimDecision.DENIED);
  assert.equal(isAllowed(ClaimDecision.DENIED), false);
  assert.equal(decideAlteration({ actorId: 'stranger', claim: null }), ClaimDecision.OPEN);
  const retired = { ownerId: 'owner', retired: true };
  assert.equal(decideAlteration({ actorId: 'stranger', claim: retired }), ClaimDecision.LOCKED, 'retired islands are locked');
  assert.equal(decideAlteration({ actorId: 'owner', claim: retired }), ClaimDecision.LOCKED, 'even for their old owner');
  assert.equal(decideAlteration({ actorId: 'friend', claim: retired, trustedIds: ['friend'] }), ClaimDecision.LOCKED);
  assert.equal(isAllowed(ClaimDecision.LOCKED), false);
});

test('protection 0.1.x trust lists read back as members of the team', () => {
  const roster = normalizeRoster({ ownerId: 'owner', trusted: [{ playerId: 'a', name: 'Ann' }, { playerId: 'a', name: 'Dup' }, { playerId: 'owner', name: 'Me' }] });
  assert.deepEqual(roster.members.map(entry => ({ ...entry })), [{ playerId: 'a', name: 'Ann', role: TeamRole.MEMBER }]);
  assert.equal(roster.ownerName, '');
  assert.deepEqual(normalizeRoster(JSON.parse(JSON.stringify(roster))), roster);
});

test('owners invite anyone, co-owners invite members, and members invite nobody', () => {
  let roster = emptyRoster('owner', 'Olive');
  roster = addMember(roster, { playerId: 'co', name: 'Cole', role: TeamRole.CO_OWNER });
  roster = addMember(roster, { playerId: 'm', name: 'Mia', role: TeamRole.MEMBER });
  assert.doesNotThrow(() => checkInvite(roster, { actorId: 'owner', playerId: 'x', name: 'X', role: TeamRole.CO_OWNER }));
  assert.doesNotThrow(() => checkInvite(roster, { actorId: 'co', playerId: 'x', name: 'X', role: TeamRole.MEMBER }));
  assert.throws(() => checkInvite(roster, { actorId: 'co', playerId: 'x', name: 'X', role: TeamRole.CO_OWNER }), { code: 'not_allowed' });
  assert.throws(() => checkInvite(roster, { actorId: 'm', playerId: 'x', name: 'X', role: TeamRole.MEMBER }), { code: 'not_allowed' });
  assert.throws(() => checkInvite(roster, { actorId: 'stranger', playerId: 'x', name: 'X', role: TeamRole.MEMBER }), { code: 'not_allowed' });
  assert.throws(() => checkInvite(roster, { actorId: 'owner', playerId: 'owner', name: 'Me', role: TeamRole.MEMBER }), { code: 'invite_owner' });
  assert.throws(() => checkInvite(roster, { actorId: 'owner', playerId: 'm', name: 'Mia', role: TeamRole.MEMBER }), { code: 'already_member' });
  assert.throws(() => checkInvite(roster, { actorId: 'owner', playerId: 'x', name: 'X', role: TeamRole.OWNER }), { code: 'invalid_role' });
  assert.deepEqual(memberIds(roster), ['co', 'm']);
  assert.equal(roleOf(roster, 'owner'), TeamRole.OWNER);
  assert.equal(roleOf(roster, 'nobody'), null);
  assert.equal(mayManage(TeamRole.CO_OWNER), true);
  assert.equal(mayManage(TeamRole.MEMBER), false);
});

test('teams hold MAX_TEAM players, and removal and roles follow who is asking', () => {
  let roster = emptyRoster('owner');
  for (let index = 0; index < MAX_TEAM; index += 1) {
    roster = addMember(roster, { playerId: `p${index}`, name: `P${index}`, role: index === 0 ? TeamRole.CO_OWNER : TeamRole.MEMBER });
  }
  assert.throws(() => checkInvite(roster, { actorId: 'owner', playerId: 'late', name: 'Late', role: TeamRole.MEMBER }), { code: 'team_full' });
  assert.throws(() => addMember(roster, { playerId: 'late', name: 'Late', role: TeamRole.MEMBER }), { code: 'team_full' });
  assert.throws(() => removeMember(roster, { actorId: 'p1', playerId: 'p2' }), { code: 'not_allowed' }, 'members remove nobody');
  assert.throws(() => removeMember(roster, { actorId: 'p0', playerId: 'p0x' }), { code: 'not_member' });
  roster = removeMember(roster, { actorId: 'p0', playerId: 'p1' });
  assert.equal(roleOf(roster, 'p1'), null, 'a co-owner removes a member');
  roster = setRole(roster, { actorId: 'owner', playerId: 'p2', role: TeamRole.CO_OWNER });
  assert.throws(() => removeMember(roster, { actorId: 'p0', playerId: 'p2' }), { code: 'not_allowed' }, 'a co-owner cannot remove a co-owner');
  assert.throws(() => setRole(roster, { actorId: 'p0', playerId: 'p3', role: TeamRole.CO_OWNER }), { code: 'not_allowed' });
  roster = removeMember(roster, { actorId: 'p2', playerId: 'p2' });
  assert.equal(roleOf(roster, 'p2'), null, 'anyone may leave');
  roster = removeMember(roster, { actorId: 'owner', playerId: 'p0' });
  assert.equal(roleOf(roster, 'p0'), null, 'the owner removes co-owners');
  assert.equal(withOwnerName(roster, 'Olive').ownerName, 'Olive');
  assert.equal(withOwnerName(withOwnerName(roster, 'Olive'), 'Olive').ownerName, 'Olive');
});

test('teamsOf lists your own team only when someone is on it', () => {
  const mine = emptyRoster('me');
  const theirs = addMember(emptyRoster('them'), { playerId: 'me', name: 'Me', role: TeamRole.MEMBER });
  assert.deepEqual(teamsOf([mine, theirs], 'me').map(roster => roster.ownerId), ['them']);
  const grown = addMember(mine, { playerId: 'x', name: 'X', role: TeamRole.MEMBER });
  assert.deepEqual(teamsOf([grown, theirs], 'me').map(roster => roster.ownerId), ['me', 'them']);
});

test('invites expire, and accepting re-checks the team and the inviter', () => {
  let roster = addMember(emptyRoster('owner', 'Olive'), { playerId: 'co', name: 'Cole', role: TeamRole.CO_OWNER });
  const invite = createInvite(roster, { actorId: 'co', playerId: 'new', name: 'Nia', role: TeamRole.MEMBER, now: 100 });
  assert.equal(invite.ownerName, 'Olive');
  assert.equal(isExpired(invite, 100 + INVITE_TICKS), true);
  assert.throws(() => acceptInvite(roster, invite, 100 + INVITE_TICKS), { code: 'invite_expired' });
  assert.throws(() => acceptInvite(emptyRoster('other'), invite, 101), { code: 'invite_mismatch' });
  const demoted = setRole(roster, { actorId: 'owner', playerId: 'co', role: TeamRole.MEMBER });
  assert.throws(() => acceptInvite(demoted, invite, 101), { code: 'not_allowed' }, 'an inviter who lost the right');
  roster = acceptInvite(roster, invite, 101);
  assert.equal(roleOf(roster, 'new'), TeamRole.MEMBER);
  assert.throws(() => acceptInvite(roster, invite, 102), { code: 'already_member' });
});
