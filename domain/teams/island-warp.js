// Island warps: each owner (or co-owner) sets one landing spot on the owner's current archipelago,
// and Survival players with an island can warp to open islands from the Visit Islands list. A warp
// belongs to one archipelago, so it stops working when those islands are retired.
//
// Warping: stand still for WARMUP_TICKS, then arrive with slow falling. If the floor under the
// warp has gone, the visitor is sent back where they came from and the warp is cleared.
import { DomainError } from '../shared/errors/domain-error.js';
import { mayManage, roleOf, isOnTeam } from '../protection/team-roster.js';
import { CLAIMED_DIMENSION, claimSlotAt } from '../protection/island-claims.js';
import { isBanned, normalizeIslandSettings } from './island-visits.js';
import { isOnIsland as isOnExpeditionIsland } from '../expeditions/expedition-island.js';

export const WARMUP_TICKS = 60;
export const COOLDOWN_TICKS = 200;
export const MOVE_LIMIT = 0.6;
export const SLOW_FALLING_TICKS = 100;
export const ARRIVAL_CHECK_TICKS = 20;
export const ARRIVAL_CHECKS = 5;

// What sits at a block position, as the Bedrock adapter sees it; null when the chunk is not loaded.
export const Ground = Object.freeze({ AIR: 'air', LIQUID: 'liquid', SOLID: 'solid' });

// The floor under a standing spot and the two blocks a player occupies. A player on a full block
// stands at a whole y; on a slab, half a block higher.
export function standingBlocks(position) {
  const feet = Math.ceil(position.y - 0.01);
  const x = Math.floor(position.x);
  const z = Math.floor(position.z);
  return { floor: { x, y: feet - 1, z }, feet: { x, y: feet, z }, head: { x, y: feet + 1, z } };
}

export function isSafeStandingSpot({ floor, feet, head }) {
  return floor === Ground.SOLID && feet === Ground.AIR && head === Ground.AIR;
}

export const Arrival = Object.freeze({ WAIT: 'wait', SAFE: 'safe', UNSAFE: 'unsafe' });

// After a warp: wait while the chunk loads, then the floor and the space above must still be clear.
export function arrivalOutcome(ground) {
  if ([ground.floor, ground.feet, ground.head].some(value => value === null || value === undefined)) {
    return Arrival.WAIT;
  }
  return isSafeStandingSpot(ground) ? Arrival.SAFE : Arrival.UNSAFE;
}

// The owner's current claim decides which archipelago a warp may be set on.
export function setWarp(settings, roster, { actorId, position, yaw, dimensionId, claim, ground }) {
  if (!mayManage(roleOf(roster, actorId))) {
    throw new DomainError('not_allowed', 'Only the owner and co-owners can set the warp.');
  }
  const slot = claimSlotAt(position, dimensionId);
  if (dimensionId !== CLAIMED_DIMENSION || slot === null || !claim || claim.slot !== slot
      || claim.ownerId !== settings.ownerId || claim.retired) {
    throw new DomainError('warp_outside', 'Stand on the island you want visitors to land on.');
  }
  if (!isSafeStandingSpot(ground)) {
    throw new DomainError('warp_unsafe', 'Stand on solid ground with room above you, not in water or lava.');
  }
  const round = value => Math.round(value * 100) / 100;
  return normalizeIslandSettings({
    ...settings,
    warp: { slot, x: round(position.x), y: round(position.y), z: round(position.z), yaw: round(Number(yaw) || 0) },
  });
}

export function clearWarp(settings, roster, { actorId }) {
  if (!mayManage(roleOf(roster, actorId))) {
    throw new DomainError('not_allowed', 'Only the owner and co-owners can remove the warp.');
  }
  return normalizeIslandSettings({ ...settings, warp: null });
}

// Cleared automatically when its floor is found missing.
export const withoutWarp = settings => normalizeIslandSettings({ ...settings, warp: null });

// The warp, if the archipelago it was set on is still the owner's and still active.
export function activeWarp(settings, claim) {
  const warp = settings?.warp;
  return warp && claim && claim.slot === warp.slot && claim.ownerId === settings.ownerId && !claim.retired ? warp : null;
}

// player: main's player fact. Hardcore islanders find their own way (Gumdum's option A).
export function checkMayWarp(player) {
  if (!player?.active) {
    throw new DomainError('no_island', 'Start your island first; warps are for islanders.');
  }
  if (player.mode !== 'survival') {
    throw new DomainError('hardcore_no_warp', 'Hardcore islanders cannot use warps. Visitors can still come to you.');
  }
}

// Whether Visit Islands offers My Island (going home) to a player: Survival islanders only, the
// same as main's home rule (Gumdum, 2026-12-07: Go Home moved from the Realm Book's Skyblock page
// to Visit Islands -> My Island). Main still decides when the player presses it.
export function mayGoHome(player) {
  return Boolean(player?.active) && player.mode === 'survival';
}

// Warps leave from an island (Gumdum, 2026-12-07: "they have to visit an island from an island";
// a warp from an expedition left Return pointing somewhere it could never go back to). The player
// must stand in the overworld square of an archipelago still in play: not the lobby or Expedition
// Island (both in the lobby's square), not an expedition copy, not another dimension. My Island
// (going home) works from anywhere, so nobody is stranded.
//
// Expedition Island again (Gumdum, 2026-12-07, choice A): after leaving an expedition a player may
// warp from Expedition Island, and Return brings them back to it (it sits in the lobby's square,
// which Return always accepts). Warps from inside an expedition copy stay refused.
// claim: main's archipelago fact for the square under the player, or null.
export function checkWarpStart({ position, dimensionId, claim }) {
  if (isOnExpeditionIsland(position, dimensionId)) {
    return;
  }
  const slot = claimSlotAt(position, dimensionId);
  if (slot === null || !claim || claim.slot !== slot || !claim.ownerId || claim.retired) {
    throw new DomainError('warp_not_from_island', 'Warps leave from an island or Expedition Island. Go home with My Island first, then warp from there.');
  }
}

// Whether a viewer may warp to an island: open (or the viewer is on its team), with an active warp,
// and the viewer not banned. Your own island is reached with My Island (going home) instead.
export function warpTarget({ viewerId, claim, roster, settings }) {
  if (!claim || claim.ownerId === viewerId) {
    return null;
  }
  const warp = activeWarp(settings, claim);
  if (!warp || isBanned(settings, viewerId)) {
    return null;
  }
  return settings.open || isOnTeam(roster, viewerId) ? warp : null;
}

// The Visit Islands list: islands whose owners are online first, then by name. Every island of a
// team the viewer is on is listed (Gumdum, 2026-12-08: a player on two teams saw only one, because
// the other owner had started over and had no warp on the new islands yet); one with no warp to
// land on comes with warp null, to say so rather than to warp.
export function visitList({ viewerId, islands, isOnline }) {
  return islands
    .filter(({ claim }) => claim && claim.ownerId !== viewerId)
    .map(({ claim, roster, settings }) => ({
      claim,
      warp: warpTarget({ viewerId, claim, roster, settings }),
      team: isOnTeam(roster, viewerId) && !isBanned(settings, viewerId),
    }))
    .filter(entry => entry.warp || entry.team)
    .map(entry => ({
      ownerId: entry.claim.ownerId,
      ownerName: entry.claim.ownerName || 'Unknown',
      slot: entry.claim.slot,
      online: Boolean(isOnline(entry.claim.ownerId)),
      team: entry.team,
      warp: entry.warp ?? null,
    }))
    .sort((a, b) => Number(b.online) - Number(a.online) || a.ownerName.localeCompare(b.ownerName));
}

export function cooldownLeft(lastWarpTick, now) {
  return Number.isFinite(lastWarpTick) ? Math.max(0, lastWarpTick + COOLDOWN_TICKS - now) : 0;
}

export const WarmupState = Object.freeze({ WAITING: 'waiting', MOVED: 'moved', READY: 'ready' });

export function startWarmup({ ownerId, position, now }) {
  return Object.freeze({ ownerId, from: Object.freeze({ x: position.x, y: position.y, z: position.z }), startedAt: now });
}

export function warmupState(warmup, position, now) {
  const moved = Math.hypot(position.x - warmup.from.x, position.y - warmup.from.y, position.z - warmup.from.z);
  if (moved > MOVE_LIMIT) {
    return WarmupState.MOVED;
  }
  return now - warmup.startedAt >= WARMUP_TICKS ? WarmupState.READY : WarmupState.WAITING;
}
