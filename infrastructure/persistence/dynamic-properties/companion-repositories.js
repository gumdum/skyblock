// Repositories for the companion add-ons, cached in memory so before-event handlers and tick-rate
// loops never touch world storage. Each companion is its own pack, so Bedrock keeps these keys
// apart from main's anyway; the prefixes keep them apart in tests too.
import { normalizeTrustList } from '../../../domain/protection/trust-list.js';
import { normalizeWaypointBook } from '../../../domain/waypoints/waypoint-book.js';
import { normalizeChallengeRecord } from '../../../domain/challenges/challenge-record.js';

const CLAIM_PREFIX = 'gsb_protection:claim:';
const TRUST_PREFIX = 'gsb_protection:trust:';
const WAYPOINT_PREFIX = 'gsb_waypoints:book:';
const CHALLENGE_PREFIX = 'gsb_challenges:record:';

function keyedRepository(store, prefix, keyOf, normalize, log) {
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
export const createTrustListRepository = (store, log) => keyedRepository(store, TRUST_PREFIX, list => list.ownerId, normalizeTrustList, log);
export const createWaypointBookRepository = (store, log) => keyedRepository(store, WAYPOINT_PREFIX, book => book.playerId, normalizeWaypointBook, log);
export const createChallengeRecordRepository = (store, log) => keyedRepository(store, CHALLENGE_PREFIX, record => record.playerId, normalizeChallengeRecord, log);

// Facts that main republishes on request do not need saving; a Map is enough.
export function createMemoryRepository(keyOf) {
  const cache = new Map();
  return Object.freeze({ get: key => cache.get(key) ?? null, save: value => cache.set(keyOf(value), value), all: () => [...cache.values()] });
}
