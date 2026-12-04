// Where players changed a slot beyond its generated islands: the chunks someone placed a block
// in or stood in. Clearing covers these. Past MAX_TOUCHED_CHUNKS the record stops listing chunks
// and marks the whole slot square instead, which is always safe, only slower to clear.
import { DomainError } from '../shared/errors/domain-error.js';
import { chunkKey, chunkOf, parseChunkKey } from './purge-plan.js';

export const MAX_TOUCHED_CHUNKS = 2000;

export function emptyTouchedArea(slot) {
  return normalizeTouchedArea({ slot });
}

export function normalizeTouchedArea(source) {
  const input = source && typeof source === 'object' ? source : {};
  if (!Number.isInteger(input.slot) || input.slot < 1) {
    throw new DomainError('invalid_slot', `A touched area needs a player slot, got ${input.slot}`);
  }
  const all = input.all === true;
  const chunks = all ? [] : [...new Set((Array.isArray(input.chunks) ? input.chunks : []).map(String))].filter(key => parseChunkKey(key));
  if (!all && chunks.length > MAX_TOUCHED_CHUNKS) {
    return Object.freeze({ slot: input.slot, all: true, chunks: Object.freeze([]) });
  }
  return Object.freeze({ slot: input.slot, all, chunks: Object.freeze(chunks) });
}

// Adds the chunk holding a block position. Returns the same area when nothing changed.
export function touch(area, position) {
  if (area.all) {
    return area;
  }
  const key = chunkKey(chunkOf(position.x), chunkOf(position.z));
  if (area.chunks.includes(key)) {
    return area;
  }
  return normalizeTouchedArea({ ...area, chunks: [...area.chunks, key] });
}
