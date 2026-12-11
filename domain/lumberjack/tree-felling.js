// Felling a tree (Gumdum, 2026-12-10: "tree capacitor", every recommended choice): chop one log
// of a tree with an axe and the rest of its logs come down too. Crouching chops one log as usual.
// Never in the lobby square (the Trading Hall's plots and Expedition Island are there), and never
// past the edge of the chopped log's own claim square, so island protection's answer for the
// first log holds for every log (a visitor's chop is refused before this ever runs).
import { LOBBY_SLOT, slotAt } from '../island-grid/archipelago-slots.js';
import { isAxe, isNaturalLeafOf, isTreeLog } from './wood-kinds.js';

const OVERWORLD = 'minecraft:overworld';

// maxLogs: the most one chop fells (a giant two-by-two tree can pass 100), nearest first.
// searchLogs: how many logs are looked through for leaves (a giant's leaves are at its top, past
// the logs it fells). reach: how far sideways from the chopped log a log may be. height: how far
// above it. minLeaves: natural leaves that must touch the logs looked through for a tree.
export const FELLING_LIMITS = Object.freeze({ maxLogs: 128, searchLogs: 256, reach: 8, height: 40, minLeaves: 3 });

export const FellingRefusal = Object.freeze({
  NOT_A_LOG: 'not_a_log',
  NOT_AN_AXE: 'not_an_axe',
  CROUCHING: 'crouching',
  LOBBY: 'lobby',
});

// Whether a chop may fell a tree at all, before any block is read.
export function mayFell({ brokenTypeId, toolTypeId, sneaking, position, dimensionId }) {
  if (!isTreeLog(brokenTypeId)) {
    return { allowed: false, reason: FellingRefusal.NOT_A_LOG };
  }
  if (!isAxe(toolTypeId)) {
    return { allowed: false, reason: FellingRefusal.NOT_AN_AXE };
  }
  if (sneaking) {
    return { allowed: false, reason: FellingRefusal.CROUCHING };
  }
  if (dimensionId === OVERWORLD && slotAt(position) === LOBBY_SLOT) {
    return { allowed: false, reason: FellingRefusal.LOBBY };
  }
  return { allowed: true, reason: null };
}

const OFFSETS = Object.freeze((() => {
  const list = [];
  for (let dy = -1; dy <= 1; dy += 1) {
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dz = -1; dz <= 1; dz += 1) {
        if (dx || dy || dz) {
          list.push(Object.freeze([dx, dy, dz]));
        }
      }
    }
  }
  return list;
})());

const keyOf = ({ x, y, z }) => `${x}|${y}|${z}`;

// The logs of the tree a chop at `origin` belongs to, nearest first, without the chopped log.
// blockAt(position) -> { typeId, states } | null. Logs join through any of the 26 blocks round
// them (branches meet corner to corner), never below the chop, within the reach and height, of
// the chopped type, and in the chopped log's claim square. isTree is false, and nothing should
// be felled, unless enough natural leaves touch what was found.
export function findTree({ origin, logTypeId, dimensionId, blockAt, limits = FELLING_LIMITS }) {
  const start = { x: Math.floor(origin.x), y: Math.floor(origin.y), z: Math.floor(origin.z) };
  const square = dimensionId === OVERWORLD ? slotAt(start) : null;
  const inReach = position => position.y >= start.y
    && position.y - start.y <= limits.height
    && Math.abs(position.x - start.x) <= limits.reach
    && Math.abs(position.z - start.z) <= limits.reach
    && (square === null || slotAt(position) === square);

  const read = new Map();
  const look = position => {
    const key = keyOf(position);
    if (!read.has(key)) {
      read.set(key, blockAt(position) ?? null);
    }
    return read.get(key);
  };

  const seen = new Set([keyOf(start)]);
  const leaves = new Set();
  const logs = [];
  const queue = [start];
  let capped = false;
  let searched = 0;
  for (let next = 0; next < queue.length; next += 1) {
    const at = queue[next];
    for (const [dx, dy, dz] of OFFSETS) {
      const position = { x: at.x + dx, y: at.y + dy, z: at.z + dz };
      const key = keyOf(position);
      if (seen.has(key)) {
        continue;
      }
      const block = look(position);
      if (isNaturalLeafOf(logTypeId, block)) {
        leaves.add(key);
        continue;
      }
      if (block?.typeId !== logTypeId || !inReach(position)) {
        continue;
      }
      seen.add(key);
      if (searched >= limits.searchLogs) {
        capped = true;
        continue;
      }
      searched += 1;
      queue.push(position);
      if (logs.length < limits.maxLogs) {
        logs.push(position);
      } else {
        capped = true;
      }
    }
  }
  return { logs, leaves: leaves.size, isTree: logs.length > 0 && leaves.size >= limits.minLeaves, capped };
}
