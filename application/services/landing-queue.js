// Safe landings at a home pad (domain/islands/home-pad.js), one at a time: read the blocks round
// the pad and say where to land. A pad far from every player is in unloaded chunks, so the area is
// loaded with a ticking area of its own first, and nobody is moved until the blocks are known.
//
// Shared by main (Go Home, arrivals, respawns) and teams (warps), each with its own ticking area.
// areaLoader: request(bounds); isReady(bounds) -> boolean; release()
// blockReader: typeAt({x, y, z}) -> block type id, or null where the chunk is not loaded
// now(): the current tick
import { LandingStatus, findLanding, landingBounds } from '../../domain/islands/home-pad.js';

// How long a landing waits for its area to load before giving up.
export const LANDING_TIMEOUT_TICKS = 200;
export const LandingResult = Object.freeze({ ...LandingStatus, TIMEOUT: 'timeout' });

export function createLandingQueue({ areaLoader, blockReader, now, log }) {
  const queue = []; // { key, pad, done, startedAt, loading }

  function remove(key) {
    const index = queue.findIndex(job => job.key === key);
    if (index < 0) {
      return false;
    }
    const [job] = queue.splice(index, 1);
    if (index === 0 && job.loading) {
      areaLoader.release();
    }
    return true;
  }

  // done(result) is called once, from tick(): { status: found, floor, onPad } | { status: none }
  // | { status: timeout }. A newer request with the same key (a player) replaces the older one.
  function request({ key, pad, done }) {
    remove(key);
    queue.push({ key, pad, done, startedAt: null, loading: false });
  }

  function finish(job, result) {
    queue.shift();
    if (job.loading) {
      areaLoader.release();
    }
    try {
      job.done(result);
    } catch (error) {
      log?.warn(`Landing for ${job.key} failed: ${error?.stack ?? error}`);
    }
  }

  function tick() {
    const job = queue[0];
    if (!job) {
      return;
    }
    const at = now();
    job.startedAt ??= at;
    const bounds = landingBounds(job.pad);
    const timedOut = at - job.startedAt >= LANDING_TIMEOUT_TICKS;
    if (job.loading && !areaLoader.isReady(bounds)) {
      if (timedOut) {
        finish(job, Object.freeze({ status: LandingResult.TIMEOUT }));
      }
      return;
    }
    const result = findLanding(position => blockReader.typeAt(position), job.pad);
    if (result.status !== LandingStatus.WAIT) {
      finish(job, result);
    } else if (!job.loading) {
      job.loading = true;
      areaLoader.request(bounds);
    } else if (timedOut) {
      finish(job, Object.freeze({ status: LandingResult.TIMEOUT }));
    }
  }

  return Object.freeze({ request, cancel: remove, tick, pending: () => queue.length });
}
