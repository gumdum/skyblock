// Island protection use cases: remembering who owns which square (from main's facts), deciding
// whether a player may alter a block there, and managing an owner's trusted players.
import { claimSlotAt, decideAlteration, isAllowed } from '../../../domain/protection/island-claims.js';
import { emptyTrustList, trustPlayer, untrustPlayer, trustedIds } from '../../../domain/protection/trust-list.js';
import { requirePorts } from '../../ports/ports.js';

export function createIslandProtection(ports) {
  requirePorts(ports, ['claims', 'trustLists']);
  const { claims, trustLists } = ports;

  function trustListOf(ownerId) {
    return trustLists.get(ownerId) ?? emptyTrustList(ownerId);
  }

  function recordClaim(fact) {
    const current = claims.get(fact.slot);
    if (!current || current.ownerId !== fact.ownerId || current.ownerName !== fact.ownerName || current.retired !== fact.retired) {
      claims.save(fact);
    }
  }

  // Read-only, so it is safe inside Bedrock before-events.
  function check({ actorId, position, dimensionId }) {
    const slot = claimSlotAt(position, dimensionId);
    const claim = slot === null ? null : claims.get(slot);
    const trusted = claim && !claim.retired && claim.ownerId ? trustedIds(trustListOf(claim.ownerId)) : [];
    const decision = decideAlteration({ actorId, claim, trustedIds: trusted });
    return { allowed: isAllowed(decision), decision, ownerName: claim?.ownerName ?? null };
  }

  function trust(ownerId, player) {
    const updated = trustPlayer(trustListOf(ownerId), player);
    trustLists.save(updated);
    return updated;
  }

  function untrust(ownerId, playerId) {
    const updated = untrustPlayer(trustListOf(ownerId), playerId);
    trustLists.save(updated);
    return updated;
  }

  function hasActiveIsland(ownerId) {
    return typeof claims.all === 'function' && claims.all().some(claim => claim.ownerId === ownerId && !claim.retired);
  }

  return Object.freeze({ recordClaim, check, trust, untrust, trustListOf, hasActiveIsland });
}
