// View-only after a Hardcore death (domain/players/hardcore-viewing.js): offering it, starting it,
// keeping the viewer over their old islands, and ending it when a new run starts.
//
// viewers  get(playerId) -> viewer | null;  save(viewer);  remove(playerId)
import {
  ViewState, offerView, startViewing, isInViewArea, viewPointAbove,
} from '../../../domain/players/hardcore-viewing.js';
import { isCleared } from '../../../domain/ownership/archipelago.js';
import { homeSpawnOf } from '../../services/archipelago-geometry.js';
import { DomainError } from '../../../domain/shared/errors/domain-error.js';
import { requirePorts } from '../../ports/ports.js';

export function createHardcoreViewing(ports) {
  requirePorts(ports, ['archipelagos']);
  const { archipelagos, viewers } = ports;
  for (const method of ['get', 'save', 'remove']) {
    if (typeof viewers?.[method] !== 'function') {
      throw new Error(`Port viewers is missing ${method}()`);
    }
  }

  // The old islands, while there is still something to look at.
  function islandsOf(viewer) {
    const archipelago = viewer ? archipelagos.get(viewer.slot) : null;
    return archipelago && archipelago.retired && !isCleared(archipelago) ? archipelago : null;
  }

  function viewPointOf(viewer) {
    return viewPointAbove(homeSpawnOf(islandsOf(viewer)));
  }

  return Object.freeze({
    // A Hardcore death: the player may look round the islands they just lost.
    offer(playerId, slot) {
      const viewer = offerView({ playerId, slot });
      if (viewer) {
        viewers.save(viewer);
      }
    },

    canView(playerId) {
      const viewer = viewers.get(playerId);
      return viewer?.state === ViewState.OFFERED && Boolean(islandsOf(viewer));
    },

    isViewing(playerId) {
      return viewers.get(playerId)?.state === ViewState.VIEWING;
    },

    // Starts viewing. Returns where to put the player.
    start(playerId) {
      const viewer = viewers.get(playerId);
      if (!viewer || !islandsOf(viewer)) {
        throw new DomainError('nothing_to_view', 'Your old islands are already gone.');
      }
      viewers.save(startViewing(viewer));
      return { at: viewPointOf(viewer) };
    },

    // Where to put a viewer back when they fly out of their old square, or null when they are in it.
    returnPoint(playerId, position, dimensionId) {
      const viewer = viewers.get(playerId);
      if (viewer?.state !== ViewState.VIEWING || !islandsOf(viewer) || isInViewArea(viewer, position, dimensionId)) {
        return null;
      }
      return viewPointOf(viewer);
    },

    // Where a viewer coming back (a rejoin) is put, or null when they are not viewing.
    viewPoint(playerId) {
      const viewer = viewers.get(playerId);
      return viewer?.state === ViewState.VIEWING && islandsOf(viewer) ? viewPointOf(viewer) : null;
    },

    // A new run, or nothing left to see: the offer or the viewing is over. True when they were viewing.
    end(playerId) {
      const viewer = viewers.get(playerId);
      if (!viewer) {
        return false;
      }
      viewers.remove(playerId);
      return viewer.state === ViewState.VIEWING;
    },
  });
}
