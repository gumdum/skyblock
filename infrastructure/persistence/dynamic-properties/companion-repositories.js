// Repositories for the companion add-ons, cached in memory so before-event handlers and tick-rate
// loops never touch world storage. Each companion is its own pack, so Bedrock keeps these keys
// apart from main's anyway; the prefixes keep them apart in tests too.
import { normalizeRoster } from '../../../domain/protection/team-roster.js';

const CLAIM_PREFIX = 'gsb_protection:claim:';
// Team rosters keep the key trust lists had, so protection 0.1.x trust carries over as members.
const ROSTER_PREFIX = 'gsb_protection:trust:';

export function keyedRepository(store, prefix, keyOf, normalize, log) {
  const cache = new Map();
  for (const key of store.keys(prefix)) {
    try {
      const value = normalize(store.read(key));
      if (value) {
        cache.set(keyOf(value), value);
      }
    } catch (error) {
      log?.warn(`Ignoring unreadable ${key}: ${error}`);
    }
  }
  return Object.freeze({
    get: key => cache.get(key) ?? null,
    save(value) {
      store.write(prefix + keyOf(value), value);
      cache.set(keyOf(value), value);
    },
    all: () => [...cache.values()],
  });
}

function normalizeClaim(source) {
  if (!source || !Number.isInteger(source.slot)) {
    return null;
  }
  return Object.freeze({ slot: source.slot, ownerId: String(source.ownerId ?? ''), ownerName: String(source.ownerName ?? ''), retired: source.retired === true });
}

export const createClaimRepository = (store, log) => keyedRepository(store, CLAIM_PREFIX, claim => claim.slot, normalizeClaim, log);
export const createRosterRepository = (store, log) => keyedRepository(store, ROSTER_PREFIX, roster => roster.ownerId, normalizeRoster, log);

// Facts that main republishes on request do not need saving; a Map is enough.
export function createMemoryRepository(keyOf) {
  const cache = new Map();
  return Object.freeze({ get: key => cache.get(key) ?? null, save: value => cache.set(keyOf(value), value), all: () => [...cache.values()] });
}
