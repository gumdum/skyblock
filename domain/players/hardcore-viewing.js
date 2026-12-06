// Looking round your islands after a Hardcore death (Gumdum, 2026-12-06: "offer a player that has
// died in hardcore to go into view-only mode like you normally do in hardcore..flying and all so
// they can view their area", then "from view only, they use their realm book to start a new island
// as normal").
//
// A Hardcore death offers it; Start Over does not. A viewer flies as a spectator inside their old
// archipelago's square only, never over anyone else's islands, and starting a new run ends it.
// The old islands are not cleared while the viewer is there: the clearing worker waits for an
// empty square.
import { slotAt } from '../island-grid/archipelago-slots.js';

export const ViewState = Object.freeze({ OFFERED: 'offered', VIEWING: 'viewing' });
// Viewing starts this many blocks above the old home island's spawn.
export const VIEW_LIFT = 12;

export function normalizeViewer(source) {
  const input = source && typeof source === 'object' ? source : {};
  const playerId = String(input.playerId ?? '').trim();
  if (!playerId || !Number.isInteger(input.slot) || input.slot < 1 || !Object.values(ViewState).includes(input.state)) {
    return null;
  }
  return Object.freeze({ playerId, slot: input.slot, state: input.state });
}

export function offerView({ playerId, slot }) {
  return normalizeViewer({ playerId, slot, state: ViewState.OFFERED });
}

export function startViewing(viewer) {
  return normalizeViewer({ ...viewer, state: ViewState.VIEWING });
}

export function isInViewArea(viewer, position, dimensionId) {
  return dimensionId === 'minecraft:overworld' && Boolean(position) && slotAt(position) === viewer.slot;
}

export function viewPointAbove(spawn) {
  return Object.freeze({ x: spawn.x, y: spawn.y + VIEW_LIFT, z: spawn.z });
}
