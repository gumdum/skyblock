// Archipelago slots: one per player run, laid out on a square spiral around the lobby.
import { DomainError } from '../shared/errors/domain-error.js';

export const SLOT_SPACING = 1024;
export const ISLAND_BASE_Y = 64;
export const LOBBY_SLOT = 0;
export const FIRST_PLAYER_SLOT = 1;

// Grid coordinates of spiral step n (0 is the origin), walking right, up, left, down
// with run lengths 1, 1, 2, 2, 3, 3, ...
export function spiralCoordinate(index) {
  const target = Math.floor(Number(index));
  if (!Number.isFinite(target) || target < 0) {
    throw new DomainError('invalid_slot', `Slot index must be a non-negative integer, got ${index}`);
  }

  let x = 0;
  let z = 0;
  let step = 0;
  let run = 1;
  const directions = [[1, 0], [0, 1], [-1, 0], [0, -1]];
  let direction = 0;

  while (step < target) {
    for (let repeat = 0; repeat < 2 && step < target; repeat += 1) {
      const [dx, dz] = directions[direction];
      const moves = Math.min(run, target - step);
      x += dx * moves;
      z += dz * moves;
      step += moves;
      direction = (direction + 1) % 4;
    }
    run += 1;
  }

  return { x, z };
}

// Inverse of spiralCoordinate: the spiral step that lands on grid cell (gx, gz). Walks the spiral
// one straight run at a time, so the cost grows with the distance from the origin, not its square.
export function spiralIndex(gx, gz) {
  const tx = Math.trunc(Number(gx));
  const tz = Math.trunc(Number(gz));
  if (!Number.isFinite(tx) || !Number.isFinite(tz)) {
    throw new DomainError('invalid_cell', `Grid cell must be finite, got ${gx},${gz}`);
  }
  if (tx === 0 && tz === 0) {
    return 0;
  }
  const directions = [[1, 0], [0, 1], [-1, 0], [0, -1]];
  const lastRun = 2 * Math.max(Math.abs(tx), Math.abs(tz)) + 2;
  let x = 0;
  let z = 0;
  let step = 0;
  let direction = 0;
  for (let run = 1; run <= lastRun; run += 1) {
    for (let repeat = 0; repeat < 2; repeat += 1) {
      const [dx, dz] = directions[direction];
      const along = dx !== 0 ? (tz === z ? (tx - x) * dx : 0) : (tx === x ? (tz - z) * dz : 0);
      if (along >= 1 && along <= run) {
        return step + along;
      }
      x += dx * run;
      z += dz * run;
      step += run;
      direction = (direction + 1) % 4;
    }
  }
  throw new DomainError('invalid_cell', `No spiral step reaches ${tx},${tz}`);
}

// The slot whose square of the world (SLOT_SPACING wide, centred on the slot) holds a position.
// Slot 0 is the lobby's square.
export function slotAt(position) {
  const half = SLOT_SPACING / 2;
  return spiralIndex(Math.floor((position.x + half) / SLOT_SPACING), Math.floor((position.z + half) / SLOT_SPACING));
}

// World centre of a player slot. Slot 0 is the lobby and can never hold an archipelago.
export function slotCenter(slot) {
  if (slot === LOBBY_SLOT) {
    throw new DomainError('lobby_slot', 'Slot 0 is the lobby and is never allocated.');
  }
  const { x, z } = spiralCoordinate(slot);
  return { x: x * SLOT_SPACING, y: ISLAND_BASE_Y, z: z * SLOT_SPACING };
}

// Slots are handed out in order and never reused, so a retired archipelago is never overwritten.
export function allocateSlot(nextSlot) {
  const slot = Math.max(FIRST_PLAYER_SLOT, Math.floor(Number(nextSlot) || FIRST_PLAYER_SLOT));
  return { slot, nextSlot: slot + 1 };
}
