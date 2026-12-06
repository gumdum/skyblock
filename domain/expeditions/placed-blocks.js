// Blocks players placed in an expedition copy (Gumdum, 2026-12-06: "i need to remove any placed
// block"). An expedition's ground is locked by its kind (expedition-ground.js), so a block of a
// locked kind that a player brings in would be stuck. A copy remembers where players placed blocks
// of a locked kind, and those spots can be broken again. The spot is remembered rather than the
// block, so dirt a player places and then tills stays theirs. Spots are kept relative to the copy's
// centre, up to PLACED_LIMIT per copy; past that the oldest are forgotten (and lock again).
import { LOCKED_GROUND } from './expedition-ground.js';

export const PLACED_LIMIT = 1500;

// Whether a block of this kind would be locked in a copy of `expedition`, so its spot is worth
// remembering when a player places one.
export function isLockableKind(expedition, typeId) {
  return Boolean(expedition) && (LOCKED_GROUND.includes(typeId) || Boolean(expedition.lockedBlocks?.includes(typeId)));
}

const cellOf = (centre, position) => [
  Math.floor(position.x) - centre.x,
  Math.floor(position.y) - centre.y,
  Math.floor(position.z) - centre.z,
];
const sameCell = (a, b) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];

export function normalizePlaced(source) {
  if (!source || !Number.isInteger(source.index)) {
    return null;
  }
  const cells = (Array.isArray(source.cells) ? source.cells : [])
    .filter(cell => Array.isArray(cell) && cell.length === 3 && cell.every(Number.isInteger))
    .slice(-PLACED_LIMIT)
    .map(cell => Object.freeze([...cell]));
  return Object.freeze({ index: source.index, cells: Object.freeze(cells) });
}

export const emptyPlaced = index => normalizePlaced({ index, cells: [] });

export function isPlaced(record, centre, position) {
  if (!record || !position) {
    return false;
  }
  const cell = cellOf(centre, position);
  return record.cells.some(known => sameCell(known, cell));
}

// The record with this spot remembered (moved to the newest end if it was already there).
export function withPlaced(record, centre, position) {
  const cell = cellOf(centre, position);
  const kept = record.cells.filter(known => !sameCell(known, cell));
  return normalizePlaced({ index: record.index, cells: [...kept, cell] });
}

export function withoutPlaced(record, centre, position) {
  const cell = cellOf(centre, position);
  return normalizePlaced({ index: record.index, cells: record.cells.filter(known => !sameCell(known, cell)) });
}
