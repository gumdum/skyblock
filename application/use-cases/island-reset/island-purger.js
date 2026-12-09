// Clears retired islands once their archive period is over: one slot at a time, one chunk at a
// time, in the background. Each tile of chunks is loaded with its own ticking area before
// anything is cleared, nothing is written to an unloaded chunk, progress is saved so a restart
// resumes where it stopped, and a slot is never touched while any player is inside its square.
//
// Planning a clearing needs every island's edges, and those come only from its full blueprint
// (trees and other features reach past the island's radius). Building all of a set's blueprints
// in one tick froze BDS 1.26.70.3 for 1.2 to 1.6 seconds at the start of every clearing and
// every resume (main 0.1.31's slow-tick log, 2026-12-09), so they are built one island a tick,
// and a slot's edges are kept so a paused clearing does not plan again.
import { isPurgeDue, recordPurgeProgress, markCleared, withRetiredAt, PurgeState } from '../../../domain/ownership/archipelago.js';
import { purgeChunks, chunkClearing, tileBoundsOf, sameTile, TILE_CHUNKS } from '../../../domain/island-reset/purge-plan.js';
import { claimSlotAt } from '../../../domain/protection/island-claims.js';
import { blueprintOf, islandsOf } from '../../services/archipelago-geometry.js';
import { requirePorts, WriteResult } from '../../ports/ports.js';

export const CHUNKS_PER_TICK = 1;
export const SAVE_EVERY_CHUNKS = 8;
export const LOAD_TIMEOUT_TICKS = 600;

export function createIslandPurger(ports, { heightRange, chunksPerTick = CHUNKS_PER_TICK } = {}) {
  requirePorts(ports, ['archipelagos', 'touchedAreas', 'purgeLoader', 'blockWriter', 'creatures', 'presence', 'clock', 'time', 'log']);
  const { archipelagos, touchedAreas, purgeLoader, blockWriter, creatures, presence, clock, time, log } = ports;
  if (typeof archipelagos.all !== 'function') {
    throw new Error('Port archipelagos is missing all()');
  }
  if (!heightRange || !Number.isInteger(heightRange.minY) || !Number.isInteger(heightRange.maxY)) {
    throw new Error('The island purger needs the overworld height range.');
  }
  let job = null;
  const edgeCache = new Map();
  const edgeKey = archipelago => `${archipelago.slot}:${archipelago.seed}:${archipelago.layout ?? 1}`;

  function islandEdges(archipelago, islandId) {
    return blueprintOf(archipelago, islandId).bounds;
  }

  function chunksFrom(archipelago, islandBounds) {
    return purgeChunks({ slot: archipelago.slot, islandBounds, touched: touchedAreas.get(archipelago.slot) });
  }

  function occupied(slot) {
    return presence.positions().some(position => claimSlotAt(position, position.dimensionId) === slot);
  }

  // The whole plan at once; tick() builds the same plan one island a tick.
  function planFor(archipelago) {
    const key = edgeKey(archipelago);
    if (!edgeCache.has(key)) {
      edgeCache.set(key, islandsOf(archipelago).map(island => islandEdges(archipelago, island.id)));
    }
    return chunksFrom(archipelago, edgeCache.get(key));
  }

  // Islands retired before retirement times were kept start their archive period now.
  function stampLegacy(now) {
    for (const archipelago of archipelagos.all()) {
      const stamped = withRetiredAt(archipelago, now);
      if (stamped !== archipelago) {
        archipelagos.save(stamped);
        log.info(`Slot ${archipelago.slot} was retired before retirement times were kept; its archive period starts now.`);
      }
    }
  }

  // A clearing under way first, then the slot that has waited longest.
  function pickNext() {
    const now = time.now();
    stampLegacy(now);
    const due = archipelagos.all()
      .filter(archipelago => isPurgeDue(archipelago, now) && !occupied(archipelago.slot))
      .sort((a, b) => Number(b.purge?.state === PurgeState.CLEARING) - Number(a.purge?.state === PurgeState.CLEARING) || a.retiredAt - b.retiredAt);
    const archipelago = due[0];
    if (!archipelago) {
      return null;
    }
    const key = edgeKey(archipelago);
    const islandIds = islandsOf(archipelago).map(island => island.id);
    const job = { slot: archipelago.slot, archipelago, key, islandIds, edges: edgeCache.get(key)?.slice() ?? [], phase: 'planning' };
    return job;
  }

  // Builds one island's blueprint for the plan; returns true once every island has its edges.
  function planStep(current) {
    if (current.edges.length < current.islandIds.length) {
      current.edges.push(islandEdges(current.archipelago, current.islandIds[current.edges.length]));
    }
    if (current.edges.length < current.islandIds.length) {
      return false;
    }
    if (edgeCache.size > 16) {
      edgeCache.clear();
    }
    edgeCache.set(current.key, current.edges);
    return true;
  }

  // The plan is ready: work out where to start and load the first tile.
  function startClearing(current) {
    const { archipelago } = current;
    const chunks = chunksFrom(archipelago, current.edges);
    // The plan is ordered by tile, so progress saved under another tile size (or before sizes
    // were saved) does not point at the same chunk: start again. Clearing a chunk twice is harmless.
    const saved = archipelago.purge?.index ?? 0;
    const sameSize = archipelago.purge?.tile === TILE_CHUNKS;
    const index = sameSize ? Math.min(saved, chunks.length) : 0;
    if (saved > 0 && !sameSize) {
      log.info(`Clearing slot ${archipelago.slot} starts again from its first chunk: the tile size changed.`);
    }
    if (index === 0) {
      log.info(`Clearing slot ${archipelago.slot}: ${chunks.length} chunks.`);
    }
    Object.assign(current, { chunks, index, sinceSave: 0, phase: 'loading', tile: null, waitingSince: clock.tick() });
    if (current.index >= current.chunks.length) {
      return finish(current);
    }
    save(current);
    loadTile(current);
    return 'loading';
  }

  function save(current) {
    const archipelago = archipelagos.get(current.slot);
    if (archipelago) {
      archipelagos.save(recordPurgeProgress(archipelago, current.index, TILE_CHUNKS));
    }
    current.sinceSave = 0;
  }

  function release() {
    purgeLoader.release();
    job = null;
  }

  function loadTile(current) {
    current.tile = tileBoundsOf(current.chunks[current.index], heightRange);
    current.phase = 'loading';
    current.waitingSince = clock.tick();
    purgeLoader.request(current.tile);
  }

  // Clears one chunk. Returns false when its area is not loaded.
  function clearChunk(chunk) {
    const { fills, volume } = chunkClearing(chunk, heightRange);
    for (const step of fills) {
      if (blockWriter.apply(step) === WriteResult.UNLOADED) {
        return false;
      }
    }
    return creatures.clear(volume) !== WriteResult.UNLOADED;
  }

  function finish(current) {
    const archipelago = archipelagos.get(current.slot);
    if (archipelago) {
      archipelagos.save(markCleared(archipelago));
    }
    log.info(`Cleared slot ${current.slot} (${current.chunks.length} chunks).`);
    release();
    return 'cleared';
  }

  // Called every tick while island building is idle. Returns a short status string.
  function tick() {
    if (!job) {
      job = pickNext();
      if (!job) {
        return 'idle';
      }
    }
    const current = job;
    if (occupied(current.slot)) {
      if (current.phase !== 'planning') {
        log.info(`Clearing slot ${current.slot} paused: a player is there.`);
        save(current);
      }
      release();
      return 'occupied';
    }
    if (current.phase === 'planning') {
      return planStep(current) ? startClearing(current) : 'planning';
    }
    if (current.phase === 'loading') {
      if (!purgeLoader.isReady(current.tile)) {
        if (clock.tick() - current.waitingSince > LOAD_TIMEOUT_TICKS) {
          log.warn(`Clearing slot ${current.slot}: the area did not load in time; will retry.`);
          save(current);
          release();
        }
        return 'loading';
      }
      current.phase = 'clearing';
    }
    for (let done = 0; done < chunksPerTick && current.index < current.chunks.length; done += 1) {
      const chunk = current.chunks[current.index];
      if (!clearChunk(chunk)) {
        save(current);
        loadTile(current);
        return 'loading';
      }
      current.index += 1;
      current.sinceSave += 1;
      if (current.sinceSave >= SAVE_EVERY_CHUNKS) {
        save(current);
      }
      const next = current.chunks[current.index];
      if (next && !sameTile(chunk, next)) {
        save(current);
        loadTile(current);
        return 'clearing';
      }
    }
    if (current.index >= current.chunks.length) {
      return finish(current);
    }
    return 'clearing';
  }

  function currentJob() {
    if (!job) {
      return null;
    }
    return job.phase === 'planning'
      ? { slot: job.slot, index: job.edges.length, total: job.islandIds.length, phase: job.phase }
      : { slot: job.slot, index: job.index, total: job.chunks.length, phase: job.phase };
  }

  function stop() {
    if (job) {
      if (job.phase !== 'planning') {
        save(job);
      }
      release();
    }
  }

  return Object.freeze({ tick, currentJob, stop, planFor });
}
