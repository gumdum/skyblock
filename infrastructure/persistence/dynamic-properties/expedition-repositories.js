// The expeditions add-on's saved data: its copies, each player's trip (where Return goes and which
// expedition they are in), each explorer's bindings and life, where players placed blocks in each
// copy, and the signature of the Expedition Island it last built.
import { keyedRepository } from './companion-repositories.js';
import { normalizeInstance } from '../../../domain/expeditions/instance-pool.js';
import { normalizeReturnPoint } from '../../../domain/expeditions/expedition-trips.js';
import { normalizeExplorer } from '../../../domain/expeditions/expedition-bindings.js';
import { normalizePlaced } from '../../../domain/expeditions/placed-blocks.js';

const INSTANCE_PREFIX = 'gsb_expeditions:instance:';
const TRIP_PREFIX = 'gsb_expeditions:trip:';
const EXPLORER_PREFIX = 'gsb_expeditions:explorer:';
const PLACED_PREFIX = 'gsb_expeditions:placed:';
const ISLAND_KEY = 'gsb_expeditions:island';

function removable(store, prefix, keyOf, normalize, log) {
  const repository = keyedRepository(store, prefix, keyOf, normalize, log);
  const removed = new Set();
  return Object.freeze({
    get: key => (removed.has(String(key)) ? null : repository.get(key)),
    save(value) {
      removed.delete(String(keyOf(value)));
      repository.save(value);
    },
    all: () => repository.all().filter(value => !removed.has(String(keyOf(value)))),
    remove(key) {
      removed.add(String(key));
      store.remove(prefix + key);
    },
  });
}

export const createInstanceRepository = (store, log) => removable(store, INSTANCE_PREFIX, instance => instance.index, normalizeInstance, log);
export const createExplorerRepository = (store, log) => removable(store, EXPLORER_PREFIX, explorer => explorer.playerId, normalizeExplorer, log);
// Where players placed blocks of a locked kind in each copy (placed-blocks.js).
export const createPlacedRepository = (store, log) => removable(store, PLACED_PREFIX, record => record.index, normalizePlaced, log);
export const createReturnPointRepository = (store, log) => removable(store, TRIP_PREFIX, point => point.playerId, normalizeReturnPoint, log);

export function createIslandStateRepository(store) {
  return Object.freeze({
    get: () => store.read(ISLAND_KEY)?.signature ?? null,
    save: signature => store.write(ISLAND_KEY, { signature }),
  });
}
