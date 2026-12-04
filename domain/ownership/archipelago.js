// The Archipelago aggregate: one player's run in one slot, and how far each island is built.
// Island geometry is not stored; it is recomputed from the seed whenever it is needed.
import { layoutArchipelago } from '../islands/archipelago-layout.js';
import { DomainError } from '../shared/errors/domain-error.js';

export const IslandStatus = Object.freeze({ PENDING: 'pending', BUILDING: 'building', BUILT: 'built' });

export function createArchipelago({ slot, ownerId, ownerName, seed, createdDay }) {
  const islands = layoutArchipelago(seed).map(island => ({ id: island.id, status: IslandStatus.PENDING, progress: 0 }));
  return normalizeArchipelago({ slot, ownerId, ownerName, seed, createdDay, retired: false, islands });
}

export function normalizeArchipelago(source) {
  const input = source && typeof source === 'object' ? source : {};
  if (!Number.isInteger(input.slot) || input.slot < 1) {
    throw new DomainError('invalid_slot', `Archipelago slot must be a positive integer, got ${input.slot}`);
  }
  return Object.freeze({
    slot: input.slot,
    ownerId: String(input.ownerId ?? ''),
    ownerName: String(input.ownerName ?? ''),
    seed: Number(input.seed) >>> 0,
    createdDay: Number.isFinite(input.createdDay) ? input.createdDay : 0,
    retired: Boolean(input.retired),
    islands: Object.freeze((Array.isArray(input.islands) ? input.islands : []).map(island => Object.freeze({
      id: String(island.id),
      status: Object.values(IslandStatus).includes(island.status) ? island.status : IslandStatus.PENDING,
      progress: Number.isInteger(island.progress) && island.progress >= 0 ? island.progress : 0,
    }))),
  });
}

// Next island to build: whichever is already under way, otherwise the first pending one in
// layout order (home first). Retired archipelagos are never built further.
export function nextIslandToBuild(archipelago) {
  if (archipelago.retired) {
    return null;
  }
  return archipelago.islands.find(island => island.status === IslandStatus.BUILDING)
    ?? archipelago.islands.find(island => island.status === IslandStatus.PENDING)
    ?? null;
}

function updateIsland(archipelago, islandId, change) {
  if (!archipelago.islands.some(island => island.id === islandId)) {
    throw new DomainError('unknown_island', `Archipelago ${archipelago.slot} has no island ${islandId}`);
  }
  return normalizeArchipelago({
    ...archipelago,
    islands: archipelago.islands.map(island => (island.id === islandId ? { ...island, ...change } : island)),
  });
}

export function recordProgress(archipelago, islandId, progress) {
  return updateIsland(archipelago, islandId, { status: IslandStatus.BUILDING, progress });
}

export function markBuilt(archipelago, islandId) {
  return updateIsland(archipelago, islandId, { status: IslandStatus.BUILT, progress: 0 });
}

// Retiring never clears blocks; the islands stay where they are, unowned and never rebuilt.
export function retire(archipelago) {
  return normalizeArchipelago({ ...archipelago, retired: true });
}

export function isHomeBuilt(archipelago) {
  return archipelago.islands.find(island => island.id === 'home')?.status === IslandStatus.BUILT;
}

export function builtCount(archipelago) {
  return archipelago.islands.filter(island => island.status === IslandStatus.BUILT).length;
}

export function isComplete(archipelago) {
  return archipelago.islands.every(island => island.status === IslandStatus.BUILT);
}
