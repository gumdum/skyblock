// Repositories for profiles, archipelagos, and the slot counter, cached in memory so tick-rate
// readers (HUD, build worker) never hit world storage.
import { normalizeProfile } from '../../../domain/players/player-profile.js';
import { normalizeArchipelago, isComplete } from '../../../domain/ownership/archipelago.js';
import { allocateSlot } from '../../../domain/island-grid/archipelago-slots.js';
import { normalizeTouchedArea } from '../../../domain/island-reset/touched-area.js';

const PROFILE_PREFIX = 'skyblock:player:';
const ARCHIPELAGO_PREFIX = 'skyblock:arch:';
const SLOT_COUNTER_KEY = 'skyblock:next_slot';
const TOUCHED_PREFIX = 'skyblock:touched:';

export function createProfileRepository(store) {
  const cache = new Map();
  return Object.freeze({
    get(playerId) {
      if (!cache.has(playerId)) {
        const raw = store.read(PROFILE_PREFIX + playerId);
        cache.set(playerId, raw ? normalizeProfile(raw) : null);
      }
      return cache.get(playerId);
    },
    save(profile) {
      store.write(PROFILE_PREFIX + profile.playerId, profile);
      cache.set(profile.playerId, profile);
    },
    // Every player with a saved profile (for the score sheets' startup sweep).
    ids: () => store.keys(PROFILE_PREFIX).map(key => key.slice(PROFILE_PREFIX.length)),
  });
}

export function createArchipelagoRepository(store, log) {
  const cache = new Map();
  for (const key of store.keys(ARCHIPELAGO_PREFIX)) {
    try {
      const archipelago = normalizeArchipelago(store.read(key));
      cache.set(archipelago.slot, archipelago);
    } catch (error) {
      log?.warn(`Ignoring unreadable archipelago ${key}: ${error}`);
    }
  }
  return Object.freeze({
    get: slot => cache.get(slot) ?? null,
    save(archipelago) {
      store.write(ARCHIPELAGO_PREFIX + archipelago.slot, archipelago);
      cache.set(archipelago.slot, archipelago);
    },
    listUnfinished: () => [...cache.values()].filter(archipelago => !archipelago.retired && !isComplete(archipelago)),
    all: () => [...cache.values()],
  });
}

// Slots are never reused: the counter only moves forward and is saved before the slot is used.
export function createSlotCounter(store, archipelagos) {
  return Object.freeze({
    allocate() {
      const highestUsed = Math.max(0, ...archipelagos.all().map(archipelago => archipelago.slot));
      const stored = Number(store.read(SLOT_COUNTER_KEY)) || 0;
      const { slot, nextSlot } = allocateSlot(Math.max(stored, highestUsed + 1));
      store.write(SLOT_COUNTER_KEY, nextSlot);
      return slot;
    },
  });
}

// Where players changed each slot, read on demand (only clearing needs it) and cached.
export function createTouchedAreaRepository(store, log) {
  const cache = new Map();
  return Object.freeze({
    get(slot) {
      if (!cache.has(slot)) {
        let area = null;
        try {
          const raw = store.read(TOUCHED_PREFIX + slot);
          area = raw ? normalizeTouchedArea(raw) : null;
        } catch (error) {
          log?.warn(`Ignoring unreadable touched area for slot ${slot}: ${error}`);
        }
        cache.set(slot, area);
      }
      return cache.get(slot);
    },
    save(area) {
      store.write(TOUCHED_PREFIX + area.slot, area);
      cache.set(area.slot, area);
    },
  });
}
