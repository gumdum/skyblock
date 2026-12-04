// Warp trips: asking for a warp, the stand-still warm-up, the cooldown between warps, and what to do
// on arrival. The composition root only moves players and shows messages; the timing and safety
// rules live in domain/teams/island-warp.js.
import { Arrival, WarmupState, arrivalOutcome, cooldownLeft, startWarmup, warmupState } from '../../../domain/teams/island-warp.js';
import { DomainError } from '../../../domain/shared/errors/domain-error.js';

export const TripStep = Object.freeze({ MOVED: 'moved', GONE: 'gone', GO: 'go' });

export function createWarpTrips({ visits }) {
  const warmups = new Map(); // playerId -> warmup
  const lastWarp = new Map(); // playerId -> tick

  // Starts the warm-up; throws a readable DomainError when the warp is not allowed.
  function request({ playerId, ownerId, position, now }) {
    const wait = cooldownLeft(lastWarp.get(playerId), now);
    if (wait > 0) {
      throw new DomainError('warp_cooldown', `You can warp again in ${Math.ceil(wait / 20)} seconds.`);
    }
    visits.warpTo({ playerId, ownerId });
    warmups.set(playerId, startWarmup({ ownerId, position, now }));
  }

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

  return Object.freeze({ request, cancel, cancelTo, advance, arrived, forget });
}
