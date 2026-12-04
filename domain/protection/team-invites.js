// Invitations to an island team. An invite waits for the invited player to accept it, for up to
// INVITE_TICKS, and is dropped when either player leaves the server. Invites are never saved.
import { DomainError } from '../shared/errors/domain-error.js';
import { addMember, checkInvite } from './team-roster.js';

export const INVITE_TICKS = 20 * 60 * 10;

export function createInvite(roster, { actorId, playerId, name, role, now }) {
  checkInvite(roster, { actorId, playerId, name, role });
  return Object.freeze({
    ownerId: roster.ownerId,
    ownerName: roster.ownerName,
    playerId: String(playerId),
    name: String(name ?? ''),
    role,
    invitedBy: actorId,
    expiresAt: now + INVITE_TICKS,
  });
}

export const isExpired = (invite, now) => now >= invite.expiresAt;

// Joins the team. The roster is read again at accept time, so a full team or a lost right to
// invite still stops it.
export function acceptInvite(roster, invite, now) {
  if (isExpired(invite, now)) {
    throw new DomainError('invite_expired', 'That invite has run out. Ask for a new one.');
  }
  if (roster.ownerId !== invite.ownerId) {
    throw new DomainError('invite_mismatch', 'That invite is for another team.');
  }
  checkInvite(roster, { actorId: invite.invitedBy, playerId: invite.playerId, name: invite.name, role: invite.role });
  return addMember(roster, invite);
}
