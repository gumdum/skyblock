// The Archipelago aggregate: one player's run in one slot, and how far each island is built.
// Island geometry is not stored; it is recomputed from the seed and the archipelago's layout
// version whenever it is needed, so a new island type never moves islands already built.
//
// Lifecycle: active -> retired (a Hardcore death or Start Over; locked for everyone) -> cleared
// as soon as the clearing worker reaches it (Gumdum, 2026-12-06: "just wipe them when a player
// ends their run. there's no way to get the island back", replacing a 7-day archive), when every
// block and creature in the slot's purge area is removed.
// The slot itself is never reused.
import { layoutArchipelago, LAYOUT_VERSION } from '../islands/archipelago-layout.js';
import { DomainError } from '../shared/errors/domain-error.js';

export const IslandStatus = Object.freeze({ PENDING: 'pending', BUILDING: 'building', BUILT: 'built' });
export const PurgeState = Object.freeze({ WAITING: 'waiting', CLEARING: 'clearing', CLEARED: 'cleared' });
// No archive period any more: a retired set is due for clearing at once.
export const ARCHIVE_DAYS = 0;
export const ARCHIVE_MS = ARCHIVE_DAYS * 24 * 60 * 60 * 1000;

function normalizePurge(source, retired) {
  if (!retired) {
    return null;
  }
  const state = Object.values(PurgeState).includes(source?.state) ? source.state : PurgeState.WAITING;
  const index = Number.isInteger(source?.index) && source.index >= 0 ? source.index : 0;
  // The tile size the index counts in (the plan is ordered by tile); null in older records.
  const tile = state === PurgeState.CLEARING && Number.isInteger(source?.tile) && source.tile > 0 ? source.tile : null;
  return Object.freeze({ state, index: state === PurgeState.WAITING ? 0 : index, tile });
}

function normalizePad(pad) {
  return pad && ['x', 'y', 'z'].every(axis => Number.isInteger(pad[axis])) ? Object.freeze({ x: pad.x, y: pad.y, z: pad.z }) : null;
}

// Records where the home pad is (home-pad.js).
export function withPad(archipelago, pad) {
  return normalizeArchipelago({ ...archipelago, pad });
}

export function createArchipelago({ slot, ownerId, ownerName, seed, createdDay }) {
  const islands = layoutArchipelago(seed, LAYOUT_VERSION).map(island => ({ id: island.id, status: IslandStatus.PENDING, progress: 0 }));
  return normalizeArchipelago({ slot, ownerId, ownerName, seed, layout: LAYOUT_VERSION, createdDay, retired: false, islands });
}

export function normalizeArchipelago(source) {
  const input = source && typeof source === 'object' ? source : {};
  if (!Number.isInteger(input.slot) || input.slot < 1) {
    throw new DomainError('invalid_slot', `Archipelago slot must be a positive integer, got ${input.slot}`);
  }
  const retired = Boolean(input.retired);
  return Object.freeze({
    slot: input.slot,
    ownerId: String(input.ownerId ?? ''),
    ownerName: String(input.ownerName ?? ''),
    seed: Number(input.seed) >>> 0,
    // The layout version it was laid out with; archipelagos made before versions were kept are 1.
    layout: Number.isInteger(input.layout) && input.layout >= 1 ? input.layout : 1,
    createdDay: Number.isFinite(input.createdDay) ? input.createdDay : 0,
    retired,
    // Real time (ms) the islands were retired; null for islands retired before this was kept.
    retiredAt: retired && Number.isFinite(input.retiredAt) ? input.retiredAt : null,
    purge: normalizePurge(input.purge, retired),
    // The home pad's block once someone has landed on it (domain/islands/home-pad.js); null until
    // then. Kept because an island built before pads may have its pad away from the spawn.
    pad: normalizePad(input.pad),
    islands: Object.freeze((Array.isArray(input.islands) ? input.islands : []).map(island => Object.freeze({
      id: String(island.id),
      status: Object.values(IslandStatus).includes(island.status) ? island.status : IslandStatus.PENDING,
      progress: Number.isInteger(island.progress) && island.progress >= 0 ? island.progress : 0,
    }))),
  });
}

// Brings a run up to the newest layout without a reset (Gumdum, 2026-12-09: "IWCDrizille's
// hardcore and Gumdum1975 needs these 2 new biomes added to his world without resetting", and
// "every island they lack"). A later layout only adds islands round the ones before it, never
// moving one (archipelago-layout.js), so the islands already built stay where they are; the new
// ones join the list as pending, in build order, and the build worker builds them. A retired run
// and one already on the newest layout come back unchanged.
export function islandsToAdd(archipelago) {
  if (archipelago.retired || archipelago.layout >= LAYOUT_VERSION) {
    return [];
  }
  const have = new Set(archipelago.islands.map(island => island.id));
  return layoutArchipelago(archipelago.seed, LAYOUT_VERSION).map(island => island.id).filter(id => !have.has(id));
}

export function upgradeArchipelago(archipelago) {
  if (archipelago.retired || archipelago.layout >= LAYOUT_VERSION) {
    return archipelago;
  }
  const added = islandsToAdd(archipelago).map(id => ({ id, status: IslandStatus.PENDING, progress: 0 }));
  return normalizeArchipelago({ ...archipelago, layout: LAYOUT_VERSION, islands: [...archipelago.islands, ...added] });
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

// Retiring locks the islands where they stand and never rebuilds them. Clearing comes later.
export function retire(archipelago, now = null) {
  if (archipelago.retired) {
    return archipelago;
  }
  return normalizeArchipelago({ ...archipelago, retired: true, retiredAt: Number.isFinite(now) ? now : null });
}

// Islands retired before retirement times were kept start their archive period now.
export function withRetiredAt(archipelago, now) {
  if (!archipelago.retired || archipelago.retiredAt !== null) {
    return archipelago;
  }
  return normalizeArchipelago({ ...archipelago, retiredAt: now });
}

export function isCleared(archipelago) {
  return archipelago.purge?.state === PurgeState.CLEARED;
}

// Ends any archive period now, for operator tests of clearing. Only retired, uncleared slots.
export function expireArchive(archipelago, now) {
  if (!archipelago.retired || isCleared(archipelago)) {
    return archipelago;
  }
  return normalizeArchipelago({ ...archipelago, retiredAt: now - ARCHIVE_MS });
}

// Retired (and past ARCHIVE_DAYS, now none) and not cleared yet.
export function isPurgeDue(archipelago, now) {
  return archipelago.retired && archipelago.retiredAt !== null && !isCleared(archipelago)
    && now - archipelago.retiredAt >= ARCHIVE_MS;
}

export function purgeDueAt(archipelago) {
  return archipelago.retired && archipelago.retiredAt !== null ? archipelago.retiredAt + ARCHIVE_MS : null;
}

export function recordPurgeProgress(archipelago, index, tile = null) {
  if (!archipelago.retired) {
    throw new DomainError('not_retired', `Slot ${archipelago.slot} is still in use; it cannot be cleared.`);
  }
  return normalizeArchipelago({ ...archipelago, purge: { state: PurgeState.CLEARING, index, tile } });
}

export function markCleared(archipelago) {
  if (!archipelago.retired) {
    throw new DomainError('not_retired', `Slot ${archipelago.slot} is still in use; it cannot be cleared.`);
  }
  return normalizeArchipelago({ ...archipelago, purge: { state: PurgeState.CLEARED, index: 0 } });
}

// The biome islands (not home) this run has: 21 in layout 1, 22 in layout 2, 23 in layout 3,
// 25 since layout 4.
export function biomeIslandIds(archipelago) {
  return archipelago.islands.map(island => island.id).filter(id => id !== 'home');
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
