// Builds islands one at a time in the background. Each island's area is loaded first (a
// temporary ticking area); blocks are written in small slices per tick; progress is saved so
// a server restart resumes where it stopped. Nothing is ever written to an unloaded chunk:
// if the writer reports an unloaded chunk, the worker waits for the area again.
//
// A home island is built at full speed: its owner waits in the lobby for it. The other islands
// of a set are built slowly, with a rest between islands, because loading 25 fresh areas and
// writing every block in about ten seconds made the server warn players that it was running
// slowly (main 0.1.30).
import { isHomeBuilt, markBuilt, nextIslandToBuild, recordProgress } from '../../../domain/ownership/archipelago.js';
import { blueprintOf } from '../../services/archipelago-geometry.js';
import { requirePorts, WriteResult } from '../../ports/ports.js';

export const DEFAULT_STEPS_PER_TICK = 120;
export const BACKGROUND_STEPS_PER_TICK = 24;
export const REST_TICKS_BETWEEN_ISLANDS = 100;
export const SAVE_EVERY_STEPS = 400;
export const LOAD_TIMEOUT_TICKS = 600;

export function createBuildWorker(ports, {
  stepsPerTick = DEFAULT_STEPS_PER_TICK,
  backgroundStepsPerTick = Math.min(stepsPerTick, BACKGROUND_STEPS_PER_TICK),
  restTicks = REST_TICKS_BETWEEN_ISLANDS,
  onIslandBuilt = () => {},
} = {}) {
  requirePorts(ports, ['archipelagos', 'areaLoader', 'blockWriter', 'clock', 'log']);
  const { archipelagos, areaLoader, blockWriter, clock, log } = ports;
  let job = null;
  let restUntil = -Infinity;

  // A rest is taken only before another biome island: never while a home island is waiting
  // (its owner is in the lobby), and never once nothing is left to build.
  function shouldRest() {
    if (clock.tick() >= restUntil) {
      return false;
    }
    const waiting = archipelagos.listUnfinished().filter(archipelago => !archipelago.retired && nextIslandToBuild(archipelago));
    return waiting.length > 0 && waiting.every(isHomeBuilt);
  }

  // Homes first (someone is waiting in the lobby), then oldest slot first.
  function pickNext() {
    const candidates = archipelagos.listUnfinished()
      .filter(archipelago => !archipelago.retired && nextIslandToBuild(archipelago))
      .sort((a, b) => Number(isHomeBuilt(a)) - Number(isHomeBuilt(b)) || a.slot - b.slot);
    for (const archipelago of candidates) {
      const island = nextIslandToBuild(archipelago);
      const blueprint = blueprintOf(archipelago, island.id);
      return { slot: archipelago.slot, islandId: island.id, blueprint, index: Math.min(island.progress, blueprint.steps.length), sinceSave: 0, phase: 'loading', waitingSince: clock.tick() };
    }
    return null;
  }

  function saveProgress(current) {
    const archipelago = archipelagos.get(current.slot);
    if (archipelago) {
      archipelagos.save(recordProgress(archipelago, current.islandId, current.index));
    }
    current.sinceSave = 0;
  }

  function finish(current) {
    const archipelago = archipelagos.get(current.slot);
    areaLoader.release();
    job = null;
    restUntil = clock.tick() + restTicks;
    if (!archipelago) {
      return;
    }
    const built = markBuilt(archipelago, current.islandId);
    archipelagos.save(built);
    log.info(`Built ${current.islandId} for slot ${current.slot} (${current.blueprint.steps.length} steps).`);
    onIslandBuilt({ archipelago: built, islandId: current.islandId, blueprint: current.blueprint });
  }

  function abandon(current, reason) {
    log.warn(`Paused ${current.islandId} for slot ${current.slot}: ${reason}`);
    areaLoader.release();
    job = null;
  }

  // Called every tick or two by the presentation layer. Returns a short status string.
  function tick() {
    if (!job) {
      if (shouldRest()) {
        return 'resting';
      }
      job = pickNext();
      if (!job) {
        return 'idle';
      }
      areaLoader.request(job.blueprint.bounds);
    }

    const current = job;
    const archipelago = archipelagos.get(current.slot);
    if (!archipelago || archipelago.retired) {
      abandon(current, 'archipelago retired');
      return 'abandoned';
    }

    if (current.phase === 'loading') {
      if (!areaLoader.isReady(current.blueprint.bounds)) {
        if (clock.tick() - current.waitingSince > LOAD_TIMEOUT_TICKS) {
          abandon(current, 'area did not load in time; will retry');
        }
        return 'loading';
      }
      current.phase = 'writing';
    }

    const steps = current.blueprint.steps;
    const budget = current.islandId === 'home' ? stepsPerTick : backgroundStepsPerTick;
    for (let written = 0; written < budget && current.index < steps.length; written += 1) {
      const step = steps[current.index];
      const result = blockWriter.apply(step);
      if (result === WriteResult.UNLOADED) {
        current.phase = 'loading';
        current.waitingSince = clock.tick();
        saveProgress(current);
        return 'loading';
      }
      current.index += 1;
      current.sinceSave += 1;
      // Entities must never spawn twice after a restart, nor a starter chest be filled twice, so
      // save straight after each one.
      if (step.op === 'entity' || step.op === 'chest' || current.sinceSave >= SAVE_EVERY_STEPS) {
        saveProgress(current);
      }
    }

    if (current.index >= steps.length) {
      finish(current);
      return 'built';
    }
    return 'writing';
  }

  function currentJob() {
    return job ? { slot: job.slot, islandId: job.islandId, index: job.index, total: job.blueprint.steps.length, phase: job.phase } : null;
  }

  // Releases any loaded area (used on shutdown or when the worker is stopped).
  function stop() {
    if (job) {
      saveProgress(job);
      areaLoader.release();
      job = null;
    }
  }

  return Object.freeze({ tick, currentJob, stop });
}
