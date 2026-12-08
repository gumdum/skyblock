// Recomputes island geometry from an archipelago's seed and layout version (geometry is never
// stored).
import { layoutArchipelago } from '../../domain/islands/archipelago-layout.js';
import { buildIslandBlueprint } from '../../domain/islands/island-blueprint.js';
import { slotCenter } from '../../domain/island-grid/archipelago-slots.js';

const layoutCache = new Map();

export function islandsOf(archipelago) {
  const layout = archipelago.layout ?? 1;
  const cacheKey = `${archipelago.slot}:${archipelago.seed}:${layout}`;
  if (!layoutCache.has(cacheKey)) {
    if (layoutCache.size > 64) {
      layoutCache.clear();
    }
    layoutCache.set(cacheKey, layoutArchipelago(archipelago.seed, layout));
  }
  return layoutCache.get(cacheKey);
}

export function centreOf(archipelago) {
  return slotCenter(archipelago.slot);
}

export function blueprintOf(archipelago, islandId) {
  const island = islandsOf(archipelago).find(candidate => candidate.id === islandId);
  if (!island) {
    throw new Error(`Archipelago ${archipelago.slot} has no island ${islandId}`);
  }
  return buildIslandBlueprint({ archipelagoCenter: centreOf(archipelago), island });
}

export function homeSpawnOf(archipelago) {
  return blueprintOf(archipelago, 'home').spawn;
}
