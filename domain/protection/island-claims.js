// Island protection: every archipelago claims its whole square of the world (one slot). Only the
// owner and the players they trust may build, break, or use blocks there. The lobby square,
// unclaimed squares, and retired archipelagos are open to everyone. The Nether and the End are
// never claimed.
import { LOBBY_SLOT, slotAt } from '../island-grid/archipelago-slots.js';

export const CLAIMED_DIMENSION = 'minecraft:overworld';

export const ClaimDecision = Object.freeze({
  OPEN: 'open',       // nobody holds this square
  OWNER: 'owner',     // the actor owns it
  TRUSTED: 'trusted', // the owner trusts the actor
  DENIED: 'denied',   // someone else's island
});

// The slot a position is claimed under, or null where claims never apply.
export function claimSlotAt(position, dimensionId) {
  if (dimensionId !== CLAIMED_DIMENSION || !position) {
    return null;
  }
  const slot = slotAt(position);
  return slot === LOBBY_SLOT ? null : slot;
}

// claim: { ownerId, retired } or null; trustedIds: ids the owner trusts.
export function decideAlteration({ actorId, claim, trustedIds = [] }) {
  if (!claim || claim.retired || !claim.ownerId) {
    return ClaimDecision.OPEN;
  }
  if (claim.ownerId === actorId) {
    return ClaimDecision.OWNER;
  }
  return trustedIds.includes(actorId) ? ClaimDecision.TRUSTED : ClaimDecision.DENIED;
}

export function isAllowed(decision) {
  return decision !== ClaimDecision.DENIED;
}
