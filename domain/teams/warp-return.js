// Returning from a warp (Gumdum, 2026-12-06: "i warped to drizzles island, there is no way for me
// to return to the point i warped from"). A warp remembers the spot the player left, and Return
// takes them back to it through the same stand-still warm-up and cooldown as a warp, so it is never
// an escape from a fight. The spot must still be somewhere the player may stand: the lobby, or an
// island that is still in play and not closed to them or banning them. One spot is kept per player,
// the latest; it is used up by returning.
import { DomainError } from '../shared/errors/domain-error.js';
import { CLAIMED_DIMENSION } from '../protection/island-claims.js';
import { LOBBY_SLOT, slotAt } from '../island-grid/archipelago-slots.js';
import { EntryDecision, entryDecision } from './island-visits.js';

const round = value => Math.round(value * 100) / 100;

// The spot to remember when a warp moves a player away from `position` to the island in
// `destinationSlot`, or null to keep the spot already remembered: outside the overworld, or when
// the warp starts on the island it goes to (Gumdum, 2026-12-06: warping to Drizzle's island twice
// in a row left Return pointing at Drizzle's island). Whether the spot can still be reached is
// decided when the player asks to return.
export function returnPointFrom({ position, dimensionId, yaw, destinationSlot }) {
  if (dimensionId !== CLAIMED_DIMENSION || !position || ![position.x, position.y, position.z].every(Number.isFinite)) {
    return null;
  }
  const slot = slotAt(position);
  if (Number.isInteger(destinationSlot) && slot === destinationSlot) {
    return null;
  }
  return Object.freeze({ slot, x: round(position.x), y: round(position.y), z: round(position.z), yaw: round(Number(yaw) || 0) });
}

// Whether the player may go back to `point` now. claim: main's archipelago fact for the point's
// square (null for the lobby or a square nobody holds); roster and settings: that island's.
export function checkReturn({ playerId, point, claim, roster, settings }) {
  if (!point) {
    throw new DomainError('no_return', 'There is no spot to return to. Warp somewhere first.');
  }
  if (point.slot === LOBBY_SLOT) {
    return point;
  }
  if (!claim?.ownerId || claim.retired) {
    throw new DomainError('return_gone', 'There is no island left where you warped from, so there is no way back to it.');
  }
  const decision = entryDecision({ playerId, claim, roster, settings });
  if (decision === EntryDecision.BANNED) {
    throw new DomainError('return_banned', 'You are banned from the island you warped from.');
  }
  if (decision !== EntryDecision.WELCOME) {
    throw new DomainError('return_closed', 'The island you warped from is closed to visitors now.');
  }
  return point;
}
