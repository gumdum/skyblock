// Island protection use cases: remembering who owns which square (from main's facts), deciding
// whether a player may alter a block there, and running each owner's team: invites, joining,
// leaving, removing, and roles. Every team change is published as a TEAM_FACT for the other
// companion add-ons.
import { claimSlotAt, decideAlteration, isAllowed } from '../../../domain/protection/island-claims.js';
import {
  emptyRoster, memberIds, removeMember, setRole, teamsOf as rostersWith, withOwnerName,
} from '../../../domain/protection/team-roster.js';
import { acceptInvite, createInvite, isExpired } from '../../../domain/protection/team-invites.js';
import { DomainError } from '../../../domain/shared/errors/domain-error.js';
import { TEAM_FACT_ROUTE, teamFactOf } from '../../ports/skyblock-companion-contract.js';
import { requirePorts } from '../../ports/ports.js';

export function createIslandProtection(ports) {
  requirePorts(ports, ['claims', 'rosters', 'companionBus']);
  const { claims, rosters, companionBus } = ports;
  // Optional: told (before, after) whenever a team changes, for the score sheets.
  const teamChanged = ports.teamChanged ?? null;
  const invites = new Map(); // `${ownerId}|${playerId}` -> invite

  function knownOwnerName(ownerId) {
    return claims.all().find(claim => claim.ownerId === ownerId && claim.ownerName)?.ownerName ?? '';
  }

  function rosterOf(ownerId) {
    const roster = rosters.get(ownerId) ?? emptyRoster(ownerId);
    return roster.ownerName ? roster : withOwnerName(roster, knownOwnerName(ownerId));
  }

  function publish(roster) {
    companionBus.publish(TEAM_FACT_ROUTE, teamFactOf(roster));
  }

  function save(roster) {
    const before = rosters.get(roster.ownerId);
    rosters.save(roster);
    publish(roster);
    teamChanged?.(before, roster);
    return roster;
  }

  function recordClaim(fact) {
    const current = claims.get(fact.slot);
    if (!current || current.ownerId !== fact.ownerId || current.ownerName !== fact.ownerName || current.retired !== fact.retired) {
      claims.save(fact);
    }
    const roster = rosters.get(fact.ownerId);
    if (roster && !fact.retired && fact.ownerName && roster.ownerName !== fact.ownerName) {
      save(withOwnerName(roster, fact.ownerName));
    }
  }

  // Read-only, so it is safe inside Bedrock before-events.
  function check({ actorId, position, dimensionId }) {
    const slot = claimSlotAt(position, dimensionId);
    const claim = slot === null ? null : claims.get(slot);
    const roster = claim && !claim.retired && claim.ownerId ? rosters.get(claim.ownerId) : null;
    const team = roster ? memberIds(roster) : [];
    const decision = decideAlteration({ actorId, claim, trustedIds: team });
    return { allowed: isAllowed(decision), decision, ownerName: claim?.ownerName ?? null };
  }

  function noteOwnerName(ownerId, name) {
    const roster = rosters.get(ownerId);
    if (roster) {
      const named = withOwnerName(roster, name);
      if (named !== roster) {
        save(named);
      }
    }
  }

  const inviteKey = (ownerId, playerId) => `${ownerId}|${playerId}`;

  // A new invite replaces an older one from the same team to the same player.
  function invite({ actorId, ownerId, playerId, name, role, now }) {
    const created = createInvite(rosterOf(ownerId), { actorId, playerId, name, role, now });
    invites.set(inviteKey(ownerId, playerId), created);
    return created;
  }

  function invitesFor(playerId, now) {
    const waiting = [];
    for (const [key, pending] of invites) {
      if (isExpired(pending, now)) {
        invites.delete(key);
      } else if (pending.playerId === playerId) {
        waiting.push(pending);
      }
    }
    return waiting;
  }

  function takeInvite(ownerId, playerId) {
    const pending = invites.get(inviteKey(ownerId, playerId));
    if (!pending) {
      throw new DomainError('no_invite', 'That invite is gone. Ask for a new one.');
    }
    invites.delete(inviteKey(ownerId, playerId));
    return pending;
  }

  function accept({ playerId, ownerId, now }) {
    const pending = takeInvite(ownerId, playerId);
    return save(acceptInvite(rosterOf(ownerId), pending, now));
  }

  function decline({ playerId, ownerId }) {
    return takeInvite(ownerId, playerId);
  }

  // Invites to, from, or for the team of a player who left the server.
  function dropInvitesOf(playerId) {
    for (const [key, pending] of invites) {
      if (pending.playerId === playerId || pending.invitedBy === playerId || pending.ownerId === playerId) {
        invites.delete(key);
      }
    }
  }

  function remove({ actorId, ownerId, playerId }) {
    return save(removeMember(rosterOf(ownerId), { actorId, playerId }));
  }

  function changeRole({ actorId, ownerId, playerId, role }) {
    return save(setRole(rosterOf(ownerId), { actorId, playerId, role }));
  }

  function teamsOf(playerId) {
    const all = rosters.all().map(roster => (roster.ownerName ? roster : rosterOf(roster.ownerId)));
    return rostersWith(all, playerId);
  }

  // Every team with anyone on it, for companions that ask (and at startup).
  function publishAll() {
    for (const roster of rosters.all()) {
      if (roster.members.length) {
        publish(rosterOf(roster.ownerId));
      }
    }
  }

  function hasActiveIsland(ownerId) {
    return claims.all().some(claim => claim.ownerId === ownerId && !claim.retired);
  }

  return Object.freeze({
    recordClaim, check, rosterOf, noteOwnerName, invite, invitesFor, accept, decline, dropInvitesOf,
    remove, changeRole, teamsOf, publishAll, hasActiveIsland,
  });
}
