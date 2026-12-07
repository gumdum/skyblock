// Warp trips: asking for a warp, the stand-still warm-up, the cooldown between warps, and what to do
// on arrival. The composition root only moves players and shows messages; the timing and safety
// rules live in domain/teams/island-warp.js.
import { Arrival, WarmupState, arrivalOutcome, cooldownLeft, startWarmup, warmupState } from '../../../domain/teams/island-warp.js';
import { returnPointFrom } from '../../../domain/teams/warp-return.js';
import { DomainError } from '../../../domain/shared/errors/domain-error.js';

export const TripStep = Object.freeze({ MOVED: 'moved', GONE: 'gone', GO: 'go', RETURN: 'return' });

export function createWarpTrips({ visits }) {
  const warmups = new Map(); // playerId -> warmup
  const lastWarp = new Map(); // playerId -> tick
  // playerId -> the spot their last warp left (kept until the server restarts or they return).
  const returnPoints = new Map();

  function checkCooldown(playerId, now) {
    const wait = cooldownLeft(lastWarp.get(playerId), now);
    if (wait > 0) {
      throw new DomainError('warp_cooldown', `You can warp again in ${Math.ceil(wait / 20)} seconds.`);
    }
  }

  // Starts the warm-up; throws a readable DomainError when the warp is not allowed. Warps leave
  // from an island; standing still through the warm-up keeps the player there.
  function request({ playerId, ownerId, position, dimensionId, now }) {
    visits.warpTo({ playerId, ownerId });
    visits.checkStart({ position, dimensionId });
    checkCooldown(playerId, now);
    warmups.set(playerId, startWarmup({ ownerId, position, now }));
  }

  // Starts the warm-up for going back to where the last warp left from.
  function requestReturn({ playerId, position, now }) {
    checkCooldown(playerId, now);
    visits.returnTo({ playerId, point: returnPoints.get(playerId) ?? null });
    warmups.set(playerId, Object.freeze({ ...startWarmup({ ownerId: null, position, now }), returning: true }));
  }

  // Remembers the spot a warp to the island in `destinationSlot` is moving the player away from.
  function left(playerId, { position, dimensionId, yaw, destinationSlot }) {
    const point = returnPointFrom({ position, dimensionId, yaw, destinationSlot });
    if (point) {
      returnPoints.set(playerId, point);
    }
  }

  const hasReturn = playerId => returnPoints.has(playerId);

  function cancel(playerId) {
    return warmups.delete(playerId);
  }

  // A ban stops a warm-up to that island.
  function cancelTo(playerId, ownerId) {
    return warmups.get(playerId)?.ownerId === ownerId && warmups.delete(playerId);
  }

  // positionOf(playerId) -> position, or null when the player has gone.
  // Returns [{ playerId, ownerId, step, warp?, message? }]; GO steps start the cooldown.
  function advance(positionOf, now) {
    const steps = [];
    for (const [playerId, warmup] of warmups) {
      const position = positionOf(playerId);
      if (!position) {
        warmups.delete(playerId);
        continue;
      }
      const state = warmupState(warmup, position, now);
      if (state === WarmupState.WAITING) {
        continue;
      }
      warmups.delete(playerId);
      if (state === WarmupState.MOVED) {
        steps.push({ playerId, ownerId: warmup.ownerId, step: TripStep.MOVED });
        continue;
      }
      if (warmup.returning) {
        try {
          const point = visits.returnTo({ playerId, point: returnPoints.get(playerId) ?? null });
          returnPoints.delete(playerId);
          lastWarp.set(playerId, now);
          steps.push({ playerId, ownerId: null, step: TripStep.RETURN, warp: point });
        } catch (error) {
          steps.push({ playerId, ownerId: null, step: TripStep.GONE, message: error.message });
        }
        continue;
      }
      try {
        const warp = visits.warpTo({ playerId, ownerId: warmup.ownerId });
        lastWarp.set(playerId, now);
        steps.push({ playerId, ownerId: warmup.ownerId, step: TripStep.GO, warp });
      } catch (error) {
        steps.push({ playerId, ownerId: warmup.ownerId, step: TripStep.GONE, message: error.message });
      }
    }
    return steps;
  }

  // ground at the warp after arriving. An unsafe warp is removed.
  function arrived(ownerId, ground) {
    const outcome = arrivalOutcome(ground);
    if (outcome === Arrival.UNSAFE) {
      visits.breakWarp(ownerId);
    }
    return outcome;
  }

  function forget(playerId) {
    warmups.delete(playerId);
  }

  return Object.freeze({ request, requestReturn, left, hasReturn, cancel, cancelTo, advance, arrived, forget });
}
