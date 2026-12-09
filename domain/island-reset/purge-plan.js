// What clearing a retired slot covers: every chunk the islands stand on, with a margin for trees,
// flowing water and lava, and cobblestone generators, plus every chunk players built in or stood
// in, with a one-chunk ring. Everything stays inside the slot's own square, so a neighbour's
// islands and the lobby can never be touched.
import { LOBBY_SLOT, SLOT_SPACING, slotCenter } from '../island-grid/archipelago-slots.js';
import { DomainError } from '../shared/errors/domain-error.js';

export const CHUNK_SIZE = 16;
export const ISLAND_MARGIN_CHUNKS = 2;
export const TOUCHED_RING_CHUNKS = 1;
// Most blocks one fill may cover in Bedrock.
export const MAX_FILL_BLOCKS = 32768;
// Chunks loaded together while clearing, a 2 by 2 tile. Until main 0.1.32 it was 8 by 8: loading
// 64 chunks of a played slot at once froze the server for 1.2 to 1.3 seconds (BDS 1.26.70.3,
// 2026-12-09, measured by the slow-tick log) and players were told the server was running
// slowly. Existing chunks cost about 20 ms each to load; four stay well inside one tick.
export const TILE_CHUNKS = 2;

export const chunkOf = value => Math.floor(value / CHUNK_SIZE);
export const chunkKey = (cx, cz) => `${cx},${cz}`;

export function parseChunkKey(key) {
  const [cx, cz] = String(key).split(',').map(Number);
  return Number.isInteger(cx) && Number.isInteger(cz) ? { cx, cz } : null;
}

// The slot's square in chunk coordinates (inclusive).
export function slotChunkSquare(slot) {
  if (!Number.isInteger(slot) || slot === LOBBY_SLOT || slot < 1) {
    throw new DomainError('lobby_slot', 'The lobby is never cleared.');
  }
  const center = slotCenter(slot);
  const half = SLOT_SPACING / 2;
  return {
    min: { cx: chunkOf(center.x - half), cz: chunkOf(center.z - half) },
    max: { cx: chunkOf(center.x + half - 1), cz: chunkOf(center.z + half - 1) },
  };
}

function addRect(chunks, square, minCx, minCz, maxCx, maxCz) {
  for (let cx = Math.max(minCx, square.min.cx); cx <= Math.min(maxCx, square.max.cx); cx += 1) {
    for (let cz = Math.max(minCz, square.min.cz); cz <= Math.min(maxCz, square.max.cz); cz += 1) {
      chunks.add(chunkKey(cx, cz));
    }
  }
}

// islandBounds: [{min: {x, z}, max: {x, z}}] in blocks; touched: a touched area or null.
// Returns chunks in a fixed order (by tile, then row by row) so clearing can resume by index.
export function purgeChunks({ slot, islandBounds = [], touched = null }) {
  const square = slotChunkSquare(slot);
  const chunks = new Set();
  if (touched?.all) {
    addRect(chunks, square, square.min.cx, square.min.cz, square.max.cx, square.max.cz);
  } else {
    // One rectangle around every island also covers the bridges between them.
    if (islandBounds.length) {
      const minX = Math.min(...islandBounds.map(bounds => bounds.min.x));
      const minZ = Math.min(...islandBounds.map(bounds => bounds.min.z));
      const maxX = Math.max(...islandBounds.map(bounds => bounds.max.x));
      const maxZ = Math.max(...islandBounds.map(bounds => bounds.max.z));
      addRect(chunks, square,
        chunkOf(minX) - ISLAND_MARGIN_CHUNKS, chunkOf(minZ) - ISLAND_MARGIN_CHUNKS,
        chunkOf(maxX) + ISLAND_MARGIN_CHUNKS, chunkOf(maxZ) + ISLAND_MARGIN_CHUNKS);
    }
    for (const key of touched?.chunks ?? []) {
      const chunk = parseChunkKey(key);
      if (chunk) {
        addRect(chunks, square,
          chunk.cx - TOUCHED_RING_CHUNKS, chunk.cz - TOUCHED_RING_CHUNKS,
          chunk.cx + TOUCHED_RING_CHUNKS, chunk.cz + TOUCHED_RING_CHUNKS);
      }
    }
  }
  const tileOf = value => Math.floor(value / TILE_CHUNKS);
  return [...chunks].map(parseChunkKey).sort((a, b) => tileOf(a.cx) - tileOf(b.cx) || tileOf(a.cz) - tileOf(b.cz) || a.cx - b.cx || a.cz - b.cz);
}

// The tile (block bounds, for loading) a chunk belongs to.
export function tileBoundsOf({ cx, cz }, { minY, maxY }) {
  const tx = Math.floor(cx / TILE_CHUNKS) * TILE_CHUNKS;
  const tz = Math.floor(cz / TILE_CHUNKS) * TILE_CHUNKS;
  return {
    min: { x: tx * CHUNK_SIZE, y: minY, z: tz * CHUNK_SIZE },
    max: { x: (tx + TILE_CHUNKS) * CHUNK_SIZE - 1, y: maxY, z: (tz + TILE_CHUNKS) * CHUNK_SIZE - 1 },
  };
}

export const sameTile = (a, b) => Math.floor(a.cx / TILE_CHUNKS) === Math.floor(b.cx / TILE_CHUNKS)
  && Math.floor(a.cz / TILE_CHUNKS) === Math.floor(b.cz / TILE_CHUNKS);

// The air fills that empty one chunk from the bottom of the world to the top, each within
// Bedrock's fill limit, and the chunk's whole volume for removing creatures and items.
export function chunkClearing({ cx, cz }, { minY, maxY }) {
  const x0 = cx * CHUNK_SIZE;
  const z0 = cz * CHUNK_SIZE;
  const slab = Math.floor(MAX_FILL_BLOCKS / (CHUNK_SIZE * CHUNK_SIZE));
  const fills = [];
  for (let y = minY; y <= maxY; y += slab) {
    fills.push({
      op: 'fill',
      from: { x: x0, y, z: z0 },
      to: { x: x0 + CHUNK_SIZE - 1, y: Math.min(maxY, y + slab - 1), z: z0 + CHUNK_SIZE - 1 },
      block: 'minecraft:air',
    });
  }
  return {
    fills,
    volume: { min: { x: x0, y: minY, z: z0 }, max: { x: x0 + CHUNK_SIZE - 1, y: maxY, z: z0 + CHUNK_SIZE - 1 } },
  };
}
