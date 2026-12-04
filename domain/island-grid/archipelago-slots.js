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
