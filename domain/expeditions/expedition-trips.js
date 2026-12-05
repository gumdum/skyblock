// Getting to and from expeditions. Travelling to Expedition Island remembers where you left from,
// and Return takes you back to exactly that spot, so nobody, Hardcore players included, gets a
// free trip. Leaving an expedition always puts you back in front of the gate you used.
import { DomainError } from '../shared/errors/domain-error.js';

export function normalizeReturnPoint(source) {
  const input = source && typeof source === 'object' ? source : {};
  const playerId = String(input.playerId ?? '').trim();
  const at = input.location;
  if (!playerId) {
    throw new DomainError('bad_return_point', 'A return point needs a player.');
  }
  const location = at && ['x', 'y', 'z'].every(axis => Number.isFinite(at[axis])) ? Object.freeze({ x: at.x, y: at.y, z: at.z }) : null;
  return Object.freeze({
    playerId,
    // Where Return sends them, if they travelled here.
    location,
    dimensionId: location ? String(input.dimensionId ?? 'minecraft:overworld') : null,
    // The gate and instance of the expedition they are in, if any.
    gateId: input.gateId ? String(input.gateId) : null,
    index: Number.isInteger(input.index) ? input.index : null,
  });
}

// A trip may only start from solid ground: never while falling, flying, or swimming.
export function checkMayTrip({ onGround }) {
  if (!onGround) {
    throw new DomainError('not_on_ground', 'Stand on solid ground first.');
  }
}

export function checkMayEnter({ active, unlocked, expedition }) {
  if (!active) {
    throw new DomainError('no_island', 'Start your island first: open the Realm Book and pick Survival or Hardcore.');
  }
  if (!unlocked) {
    throw new DomainError('locked', `The ${expedition.title} gate is not open for you yet.`);
  }
}

// Nobody lights a fire in an expedition, so nobody lights a Nether portal there: a portal would be
// a way in that skips the gate, a way out that skips the exit pad, and a way to carry mobs off.
export const IGNITION_ITEMS = Object.freeze(['minecraft:flint_and_steel', 'minecraft:fire_charge']);
export const isIgnitionItem = typeId => IGNITION_ITEMS.includes(typeId);
