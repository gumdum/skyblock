// Players offered, or using, view-only after a Hardcore death (domain/players/hardcore-viewing.js).
import { normalizeViewer } from '../../../domain/players/hardcore-viewing.js';

const VIEWER_PREFIX = 'skyblock:viewer:';

export function createViewerRepository(store, log) {
  const cache = new Map();
  for (const key of store.keys(VIEWER_PREFIX)) {
    const viewer = normalizeViewer(store.read(key));
    if (viewer) {
      cache.set(viewer.playerId, viewer);
    } else {
      log?.warn(`Ignoring unreadable ${key}`);
    }
  }
  return Object.freeze({
    get: playerId => cache.get(playerId) ?? null,
    save(viewer) {
      store.write(VIEWER_PREFIX + viewer.playerId, viewer);
      cache.set(viewer.playerId, viewer);
    },
    remove(playerId) {
      store.remove(VIEWER_PREFIX + playerId);
      cache.delete(playerId);
    },
  });
}
