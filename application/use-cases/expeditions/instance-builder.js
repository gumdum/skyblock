// Builds and clears expedition instances (and Expedition Island) in the background, one job at a
// time. A job is a list of tiles; each tile's area is loaded with the add-on's own ticking area
// before any of its steps are written, and the writer refuses unloaded chunks, exactly like the
// island build worker. Jobs are not saved: after a restart the expeditions use case queues a
// clearing for anything left half-built.
import { requirePorts, WriteResult } from '../../ports/ports.js';

export const STEP_BUDGET = 48;
export const LOAD_TIMEOUT_TICKS = 600;
const FILL_COST_BLOCKS = 4096;

export const JobKind = Object.freeze({ ISLAND: 'island', BUILD: 'build', CLEAR: 'clear' });
const PRIORITY = { [JobKind.ISLAND]: 0, [JobKind.BUILD]: 1, [JobKind.CLEAR]: 2 };

function costOf(step) {
  if (step.op !== 'fill') {
    return step.op === 'jigsaw' || step.op === 'sweep' ? 8 : 1;
  }
  const volume = ['x', 'y', 'z'].reduce((total, axis) => total * (Math.abs(step.to[axis] - step.from[axis]) + 1), 1);
  return Math.max(1, Math.ceil(volume / FILL_COST_BLOCKS));
}

export function createInstanceBuilder(ports, { stepBudget = STEP_BUDGET } = {}) {
  requirePorts(ports, ['areaLoader', 'blockWriter', 'ticker', 'log']);
  const { areaLoader, blockWriter, ticker: clock, log } = ports;
  const queue = [];
  let job = null;

  // tiles: [{ bounds, steps }]; hooks: onDone(), onBounds(bounds) for placed structures.
  function enqueue({ key, kind, tiles, onDone = () => {}, onBounds = () => {}, onFailed = () => {} }) {
    if (job?.key === key || queue.some(entry => entry.key === key)) {
      return false;
    }
    queue.push({ key, kind, tiles, onDone, onBounds, onFailed, tileIndex: 0, stepIndex: 0, attempts: 0 });
    queue.sort((a, b) => PRIORITY[a.kind] - PRIORITY[b.kind]);
    return true;
  }

  function begin() {
    job = queue.shift() ?? null;
    if (job) {
      load();
    }
  }

  function load() {
    job.phase = 'loading';
    job.waitingSince = clock.tick();
    areaLoader.request(job.tiles[job.tileIndex].bounds);
  }

  function finish() {
    const done = job;
    areaLoader.release();
    job = null;
    log.info(`Expedition job ${done.key} finished.`);
    done.onDone();
  }

  function tick() {
    if (!job) {
      begin();
      if (!job) {
        return 'idle';
      }
    }
    const tile = job.tiles[job.tileIndex];
    if (job.phase === 'loading') {
      if (!areaLoader.isReady(tile.bounds)) {
        if (clock.tick() - job.waitingSince > LOAD_TIMEOUT_TICKS) {
          job.attempts += 1;
          log.warn(`Expedition job ${job.key}: area did not load (attempt ${job.attempts}).`);
          if (job.attempts >= 3) {
            const failed = job;
            areaLoader.release();
            job = null;
            failed.onFailed();
            return 'failed';
          }
          load();
        }
        return 'loading';
      }
      job.phase = 'writing';
    }
    let spent = 0;
    while (spent < stepBudget && job.stepIndex < tile.steps.length) {
      const step = tile.steps[job.stepIndex];
      const outcome = blockWriter.apply(step);
      const result = typeof outcome === 'object' && outcome ? outcome.result : outcome;
      if (result === WriteResult.UNLOADED) {
        load();
        return 'loading';
      }
      if (outcome?.bounds) {
        job.onBounds(outcome.bounds);
      }
      job.stepIndex += 1;
      spent += costOf(step);
    }
    if (job.stepIndex < tile.steps.length) {
      return 'writing';
    }
    job.tileIndex += 1;
    job.stepIndex = 0;
    if (job.tileIndex >= job.tiles.length) {
      finish();
      return 'done';
    }
    load();
    return 'loading';
  }

  // Share of the current or queued job done so far, 0..1, or null when no such job.
  function progressOf(key) {
    if (job?.key === key) {
      const total = job.tiles.reduce((sum, tile) => sum + tile.steps.length, 0) || 1;
      const done = job.tiles.slice(0, job.tileIndex).reduce((sum, tile) => sum + tile.steps.length, 0) + job.stepIndex;
      return done / total;
    }
    return queue.some(entry => entry.key === key) ? 0 : null;
  }

  function waitingAhead(key) {
    const position = queue.findIndex(entry => entry.key === key);
    return position < 0 ? 0 : position + (job ? 1 : 0);
  }

  function stop() {
    if (job) {
      areaLoader.release();
    }
  }

  return Object.freeze({ enqueue, tick, progressOf, waitingAhead, stop });
}
