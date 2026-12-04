// An island owner's team: the players who may build with them, each a member or a co-owner. The
// roster belongs to the owner, not to one archipelago, so it carries over to a fresh run after a
// Hardcore death. It grew out of the trust list (protection 0.1.x) and still reads that saved
// shape: everyone trusted becomes a member.
//
// Who may do what:
//   owner     everything below, plus changing roles, removing co-owners, and opening or closing
//             the island to visitors
//   co-owner  builds; invites and removes members; kicks and bans visitors; sets the warp
//   member    builds, breaks, and uses blocks (what trust allowed)
import { DomainError } from '../shared/errors/domain-error.js';

export const MAX_TEAM = 16;

export const TeamRole = Object.freeze({ OWNER: 'owner', CO_OWNER: 'co_owner', MEMBER: 'member' });
const MEMBER_ROLES = new Set([TeamRole.CO_OWNER, TeamRole.MEMBER]);

export const roleLabel = role => ({ owner: 'Owner', co_owner: 'Co-owner', member: 'Member' }[role] ?? 'Visitor');

export function emptyRoster(ownerId, ownerName = '') {
  return normalizeRoster({ ownerId, ownerName, members: [] });
}

export function normalizeRoster(source) {
  const input = source && typeof source === 'object' ? source : {};
  const ownerId = String(input.ownerId ?? '').trim();
  if (!ownerId) {
    throw new DomainError('missing_owner', 'A team needs an owner.');
  }
  // Protection 0.1.x saved { ownerId, trusted: [{ playerId, name }] }.
  const entries = Array.isArray(input.members) ? input.members : Array.isArray(input.trusted) ? input.trusted : [];
  const seen = new Set();
  const members = [];
  for (const entry of entries) {
    const playerId = String(entry?.playerId ?? '').trim();
    if (!playerId || playerId === ownerId || seen.has(playerId) || members.length >= MAX_TEAM) {
      continue;
    }
    seen.add(playerId);
    members.push(Object.freeze({
      playerId,
      name: String(entry.name ?? '').trim() || 'Unknown',
      role: MEMBER_ROLES.has(entry.role) ? entry.role : TeamRole.MEMBER,
    }));
  }
  return Object.freeze({ ownerId, ownerName: String(input.ownerName ?? '').trim(), members: Object.freeze(members) });
}

export function memberIds(roster) {
  return roster.members.map(entry => entry.playerId);
}

export function roleOf(roster, playerId) {
  if (!roster || !playerId) {
    return null;
  }
  if (playerId === roster.ownerId) {
    return TeamRole.OWNER;
  }
  return roster.members.find(entry => entry.playerId === playerId)?.role ?? null;
}

export function memberOf(roster, playerId) {
  return roster.members.find(entry => entry.playerId === playerId) ?? null;
}

export const isOnTeam = (roster, playerId) => roleOf(roster, playerId) !== null;

// Owner or co-owner: may invite members, remove members, kick and ban visitors, and set the warp.
export const mayManage = role => role === TeamRole.OWNER || role === TeamRole.CO_OWNER;

export function withOwnerName(roster, ownerName) {
  const name = String(ownerName ?? '').trim();
  return name && name !== roster.ownerName ? normalizeRoster({ ...roster, ownerName: name }) : roster;
}

function requireRole(role) {
  if (!MEMBER_ROLES.has(role)) {
    throw new DomainError('invalid_role', 'Choose member or co-owner.');
  }
}

// Whether actorId may invite someone into the roster with this role. Throws when not.
export function checkInvite(roster, { actorId, playerId, name, role }) {
  requireRole(role);
  const actorRole = roleOf(roster, actorId);
  if (!mayManage(actorRole)) {
    throw new DomainError('not_allowed', 'Only the owner and co-owners can invite players.');
  }
  if (role === TeamRole.CO_OWNER && actorRole !== TeamRole.OWNER) {
    throw new DomainError('not_allowed', 'Only the owner can make someone a co-owner.');
  }
  const id = String(playerId ?? '').trim();
  if (!id) {
    throw new DomainError('missing_player_id', 'Choose a player to invite.');
  }
  if (id === roster.ownerId) {
    throw new DomainError('invite_owner', 'The owner is always on their own team.');
  }
  if (memberOf(roster, id)) {
    throw new DomainError('already_member', `${name || 'That player'} is already on the team.`);
  }
  if (roster.members.length >= MAX_TEAM) {
    throw new DomainError('team_full', `A team holds up to ${MAX_TEAM} players. Remove someone first.`);
  }
}

// Adds an accepted invite. The team may have filled up while the invite waited.
export function addMember(roster, { playerId, name, role }) {
  requireRole(role);
  const id = String(playerId ?? '').trim();
  if (!id || id === roster.ownerId) {
    throw new DomainError('invite_owner', 'The owner is always on their own team.');
  }
  if (memberOf(roster, id)) {
    throw new DomainError('already_member', `${name || 'That player'} is already on the team.`);
  }
  if (roster.members.length >= MAX_TEAM) {
    throw new DomainError('team_full', `A team holds up to ${MAX_TEAM} players. Remove someone first.`);
  }
  return normalizeRoster({ ...roster, members: [...roster.members, { playerId: id, name, role }] });
}

// The owner removes anyone; a co-owner removes members; anyone may leave (actorId === playerId).
export function removeMember(roster, { actorId, playerId }) {
  const target = memberOf(roster, playerId);
  if (!target) {
    throw new DomainError('not_member', 'That player is not on the team.');
  }
  const actorRole = roleOf(roster, actorId);
  const leaving = actorId === playerId;
  const allowed = leaving
    || actorRole === TeamRole.OWNER
    || (actorRole === TeamRole.CO_OWNER && target.role === TeamRole.MEMBER);
  if (!allowed) {
    throw new DomainError('not_allowed', actorRole === TeamRole.CO_OWNER
      ? 'Only the owner can remove a co-owner.'
      : 'Only the owner and co-owners can remove players.');
  }
  return normalizeRoster({ ...roster, members: roster.members.filter(entry => entry.playerId !== playerId) });
}

// Only the owner promotes and demotes.
export function setRole(roster, { actorId, playerId, role }) {
  requireRole(role);
  if (roleOf(roster, actorId) !== TeamRole.OWNER) {
    throw new DomainError('not_allowed', 'Only the owner can change roles.');
  }
  if (!memberOf(roster, playerId)) {
    throw new DomainError('not_member', 'That player is not on the team.');
  }
  return normalizeRoster({
    ...roster,
    members: roster.members.map(entry => (entry.playerId === playerId ? { ...entry, role } : entry)),
  });
}

// The rosters (owner ids) a player belongs to: their own when it has anyone else on it, then
// every team they are a member or co-owner of.
export function teamsOf(rosters, playerId) {
  return rosters.filter(roster => (roster.ownerId === playerId && roster.members.length > 0) || memberOf(roster, playerId));
}
