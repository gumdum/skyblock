// Island downloads (Gumdum, 2026-12-10): a player can take their islands home as a .mcworld from
// gumdum.com. The download holds only what is theirs, as whole chunks:
//
//   * the slot square of their team owner's archipelago, where it is (its islands, builds, chests,
//     and mobs);
//   * the Nether under that square: a portal maps the overworld to the Nether at 1/8 scale, so a
//     square's portals lead into its own 128-block patch of the Nether, plus a chunk of margin
//     for where the game builds a portal near its target, and the Nether explored from that
//     patch (netherReach);
//   * every expedition copy of the team owner (Gumdum, 2026-12-10: "they might build something like
//     an iron farm in the village"). Copies sit 200 000 blocks away along z = -200 000, and the
//     download has no gates, so each copy moves, unchanged, into rows just north of the square,
//     close enough to bridge or fly to.
//
// The End and the rest of the Nether are not copied: the download generates them fresh from a seed
// of its own, never the server's (Gumdum, 2026-12-10), so the player gets their own dragon.
//
// The player picks how the download plays, Survival or Hardcore, whatever mode they play here
// (Gumdum, 2026-12-10: "if they are hardcore they can switch it to survival on download and vice
// versa"). It starts on the mode they play.
//
// The player also picks which day to take it from: the server keeps a snapshot of the world each
// day for a week (Gumdum, 2026-12-10: "allow players to download a certain date? like yesterday and
// keep up to a weeks worth"), so a player who died in Hardcore can still take home the run they
// lost. A download from a snapshot takes the run the player was on when it was taken.
//
// Everything here is in chunks (16 blocks), inclusive on both ends. Moves are whole chunks, so a
// moved chunk's blocks need no change, only the positions written in its chests, mobs, and ticks.
import { DomainError } from '../shared/errors/domain-error.js';
import { slotAt, slotCenter, LOBBY_SLOT, SLOT_SPACING } from '../island-grid/archipelago-slots.js';
import { instanceArea, InstanceState } from '../expeditions/instance-pool.js';

export const EXPORT_PLAN_VERSION = 1;
export const Dimension = Object.freeze({ OVERWORLD: 0, NETHER: 1 });
export const CHUNK = 16;
export const NETHER_SCALE = 8;
export const NETHER_MARGIN_CHUNKS = 1;
// Gap between the square and the first row of copies, and between copies.
export const COPY_GAP_CHUNKS = 4;
export const COPIES_PER_ROW = 4;

function chunkOf(block) {
  return Math.floor(block / CHUNK);
}

function chunkRect(minX, minZ, maxX, maxZ) {
  return Object.freeze({ x0: chunkOf(minX), z0: chunkOf(minZ), x1: chunkOf(maxX), z1: chunkOf(maxZ) });
}

// The slot's square: SLOT_SPACING wide, centred on the slot (archipelago-slots.js slotAt).
export function squareChunks(slot) {
  const centre = slotCenter(slot);
  const half = SLOT_SPACING / 2;
  return chunkRect(centre.x - half, centre.z - half, centre.x + half - 1, centre.z + half - 1);
}

// The Nether patch the square's portals lead into, with a margin.
export function netherChunks(slot) {
  const centre = slotCenter(slot);
  const half = SLOT_SPACING / 2;
  const rect = chunkRect(
    Math.floor((centre.x - half) / NETHER_SCALE),
    Math.floor((centre.z - half) / NETHER_SCALE),
    Math.floor((centre.x + half - 1) / NETHER_SCALE),
    Math.floor((centre.z + half - 1) / NETHER_SCALE),
  );
  const m = NETHER_MARGIN_CHUNKS;
  return Object.freeze({ x0: rect.x0 - m, z0: rect.z0 - m, x1: rect.x1 + m, z1: rect.z1 + m });
}

// The square whose Nether patch holds a Nether chunk (the patch of slotAt at eight times the
// distance), or null for the lobby's.
export function patchSlotOf(chunkX, chunkZ) {
  const slot = slotAt({ x: (chunkX * CHUNK + CHUNK / 2) * NETHER_SCALE, z: (chunkZ * CHUNK + CHUNK / 2) * NETHER_SCALE });
  return slot === LOBBY_SLOT ? null : slot;
}

// The Nether a player explored from their patch (Gumdum's server, 2026-12-10: IWCDrizzile's Nether
// reached 7 chunks west and 9 north of his patch, where he stood when the snapshot was taken). It
// is every explored Nether chunk joined to the patch, chunk by chunk, up to NETHER_REACH_CHUNKS
// beyond it, but never into another square's patch that has a Nether portal of its own: that one
// is somebody else's. `explored` is [[x, z], ...] of the Nether chunks the world holds and
// `portals` the Nether portals' block positions [{ x, z }]. Returns the chunks outside the patch.
export const NETHER_REACH_CHUNKS = 32;
export function netherReach({ slot, explored = [], portals = [] }) {
  const patch = netherChunks(slot);
  const inPatch = (x, z) => x >= patch.x0 && x <= patch.x1 && z >= patch.z0 && z <= patch.z1;
  const taken = new Set();
  for (const portal of portals) {
    const owner = patchSlotOf(Math.floor(portal.x / CHUNK), Math.floor(portal.z / CHUNK));
    if (owner !== null && owner !== slot) {
      taken.add(owner);
    }
  }
  const held = new Set(explored.map(([x, z]) => `${x},${z}`));
  const reached = new Set();
  const queue = [];
  for (const [x, z] of explored) {
    if (inPatch(x, z)) {
      queue.push([x, z]);
    }
  }
  const seen = new Set(queue.map(([x, z]) => `${x},${z}`));
  while (queue.length) {
    const [x, z] = queue.pop();
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dz = -1; dz <= 1; dz += 1) {
        const nx = x + dx;
        const nz = z + dz;
        const key = `${nx},${nz}`;
        if (seen.has(key) || !held.has(key)) {
          continue;
        }
        seen.add(key);
        const far = Math.max(patch.x0 - nx, nx - patch.x1, patch.z0 - nz, nz - patch.z1);
        if (far > NETHER_REACH_CHUNKS || taken.has(patchSlotOf(nx, nz))) {
          continue;
        }
        if (!inPatch(nx, nz)) {
          reached.add(key);
        }
        queue.push([nx, nz]);
      }
    }
  }
  return Object.freeze([...reached].map(key => key.split(',').map(Number)).sort((a, b) => a[0] - b[0] || a[1] - b[1]));
}

// A copy's square, grown to whatever its build reached outside it (instance-pool.js extraBounds).
export function copyChunks(instance) {
  const area = instanceArea(instance.index);
  const extra = instance.extraBounds;
  const minX = Math.min(area.min.x, extra?.min.x ?? Infinity);
  const minZ = Math.min(area.min.z, extra?.min.z ?? Infinity);
  const maxX = Math.max(area.max.x, extra?.max.x ?? -Infinity);
  const maxZ = Math.max(area.max.z, extra?.max.z ?? -Infinity);
  return chunkRect(minX, minZ, maxX, maxZ);
}

// The copies a download takes: the team owner's finished copies from their current life, one per
// expedition (the newest square if a life somehow holds two).
export function copiesForExport(instances, { ownerId, life }) {
  const chosen = new Map();
  for (const instance of instances ?? []) {
    if (instance.ownerId !== ownerId || instance.life !== life || instance.state !== InstanceState.OPEN) {
      continue;
    }
    const held = chosen.get(instance.expeditionId);
    if (!held || instance.index > held.index) {
      chosen.set(instance.expeditionId, instance);
    }
  }
  return [...chosen.values()].sort((a, b) => a.index - b.index);
}

export const DownloadMode = Object.freeze({ SURVIVAL: 'survival', HARDCORE: 'hardcore' });
export const SNAPSHOT_KEEP_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

// Both modes are always offered; the choice starts on the one the player plays.
export function downloadModes(playingMode) {
  const modes = Object.values(DownloadMode);
  return Object.freeze({ offered: Object.freeze(modes), chosen: modes.includes(playingMode) ? playingMode : DownloadMode.SURVIVAL });
}

// The snapshots a player may pick, newest first: those taken in the last SNAPSHOT_KEEP_DAYS days.
// A snapshot is { id, takenAt } with takenAt in real time (ms).
export function snapshotsOffered(snapshots, now) {
  return Object.freeze((snapshots ?? [])
    .filter(snapshot => Number.isFinite(snapshot?.takenAt) && snapshot.takenAt <= now && now - snapshot.takenAt <= SNAPSHOT_KEEP_DAYS * DAY_MS)
    .sort((a, b) => b.takenAt - a.takenAt));
}

// Snapshots past the week, which the server deletes.
export function snapshotsExpired(snapshots, now) {
  return Object.freeze((snapshots ?? []).filter(snapshot => Number.isFinite(snapshot?.takenAt) && now - snapshot.takenAt > SNAPSHOT_KEEP_DAYS * DAY_MS));
}

// The owner's run at a moment: runs take slots in order (archipelago-slots.js allocateSlot), so it
// is the earliest of their runs not yet retired then. A run retired before retiredAt was kept
// counts as long gone. Null when they had none.
export function runAt(archipelagos, ownerId, time) {
  const candidates = (archipelagos ?? []).filter(archipelago => archipelago.ownerId === ownerId
    && (!archipelago.retired || (Number.isFinite(archipelago.retiredAt) && archipelago.retiredAt > time)));
  return candidates.sort((a, b) => a.slot - b.slot)[0] ?? null;
}

// The whole download: what to copy, where moved copies land, where the player starts, and how it
// plays. `spawn` is the home island's spawn (application/services/archipelago-geometry.js homeSpawnOf).
export function exportPlan({ slot, spawn, copies = [], mode = DownloadMode.SURVIVAL, nether = {} }) {
  if (!Number.isInteger(slot) || slot < 1) {
    throw new DomainError('invalid_slot', `A download needs a player slot, got ${slot}`);
  }
  if (!spawn || ![spawn.x, spawn.y, spawn.z].every(Number.isFinite)) {
    throw new DomainError('invalid_spawn', 'A download needs the home island spawn.');
  }
  if (!Object.values(DownloadMode).includes(mode)) {
    throw new DomainError('invalid_mode', `A download is Survival or Hardcore, got ${mode}`);
  }
  const square = squareChunks(slot);
  const areas = [
    { label: 'islands', dimension: Dimension.OVERWORLD, from: square, move: { dx: 0, dz: 0 } },
    { label: 'nether', dimension: Dimension.NETHER, from: netherChunks(slot), move: { dx: 0, dz: 0 } },
  ];
  const explored = netherReach({ slot, explored: nether.explored, portals: nether.portals });
  if (explored.length) {
    areas.push({ label: 'nether-explored', dimension: Dimension.NETHER, chunks: explored, move: { dx: 0, dz: 0 } });
  }

  // Rows of copies north of the square, west to east, each row north of the last.
  let rowSouth = square.z0 - COPY_GAP_CHUNKS - 1;
  let x = square.x0;
  let rowDepth = 0;
  copies.forEach((instance, position) => {
    if (position > 0 && position % COPIES_PER_ROW === 0) {
      rowSouth -= rowDepth + COPY_GAP_CHUNKS;
      x = square.x0;
      rowDepth = 0;
    }
    const from = copyChunks(instance);
    const width = from.x1 - from.x0 + 1;
    const depth = from.z1 - from.z0 + 1;
    const to = { x0: x, z0: rowSouth - depth + 1 };
    areas.push({
      label: `expedition:${instance.expeditionId}`,
      dimension: Dimension.OVERWORLD,
      from,
      move: { dx: to.x0 - from.x0, dz: to.z0 - from.z0 },
    });
    x += width + COPY_GAP_CHUNKS;
    rowDepth = Math.max(rowDepth, depth);
  });

  return Object.freeze({
    version: EXPORT_PLAN_VERSION,
    slot,
    mode,
    spawn: Object.freeze({ x: Math.floor(spawn.x), y: Math.floor(spawn.y), z: Math.floor(spawn.z) }),
    areas: Object.freeze(areas.map(area => Object.freeze({ ...area, move: Object.freeze(area.move) }))),
  });
}
