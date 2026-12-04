// Clearing an instance's square back to void: tile by tile, each tile small enough to load with
// one ticking area, each fill within Bedrock's 32768-block limit. Monsters and dropped items in a
// tile go first, then its blocks.
import { instanceArea } from './instance-pool.js';

export const CLEAR_TILE = 48;
const SLAB = 16;

function coveredArea(instance) {
  const area = instanceArea(instance.index);
  const extra = instance.extraBounds;
  if (!extra) {
    return area;
  }
  return {
    min: { x: Math.min(area.min.x, extra.min.x), y: Math.max(-64, Math.min(area.min.y, extra.min.y)), z: Math.min(area.min.z, extra.min.z) },
    max: { x: Math.max(area.max.x, extra.max.x), y: Math.min(319, Math.max(area.max.y, extra.max.y)), z: Math.max(area.max.z, extra.max.z) },
  };
}

// [{ bounds, steps }] in order. A slab is 16 x 16 x (at most 128) blocks.
export function clearPlan(instance) {
  const { min, max } = coveredArea(instance);
  const tiles = [];
  for (let tx = min.x; tx <= max.x; tx += CLEAR_TILE) {
    for (let tz = min.z; tz <= max.z; tz += CLEAR_TILE) {
      const bounds = {
        min: { x: tx, y: min.y, z: tz },
        max: { x: Math.min(max.x, tx + CLEAR_TILE - 1), y: max.y, z: Math.min(max.z, tz + CLEAR_TILE - 1) },
      };
      const steps = [{ op: 'sweep', from: bounds.min, to: bounds.max }];
      for (let x = bounds.min.x; x <= bounds.max.x; x += SLAB) {
        for (let z = bounds.min.z; z <= bounds.max.z; z += SLAB) {
          for (let y = bounds.min.y; y <= bounds.max.y; y += 128) {
            steps.push({
              op: 'fill',
              from: { x, y, z },
              to: { x: Math.min(bounds.max.x, x + SLAB - 1), y: Math.min(bounds.max.y, y + 127), z: Math.min(bounds.max.z, z + SLAB - 1) },
              block: 'minecraft:air',
            });
          }
        }
      }
      tiles.push({ bounds, steps });
    }
  }
  return tiles;
}
