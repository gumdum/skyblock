// Loads one build area at a time with a temporary ticking area, and reports it ready only
// when every chunk the island touches is loaded.

export const BUILD_AREA_NAME = 'skyblock_build';
const CHUNK = 16;

function chunkProbePoints(bounds) {
  const points = [];
  const y = Math.max(-63, Math.min(319, Math.floor((bounds.min.y + bounds.max.y) / 2)));
  for (let x = Math.floor(bounds.min.x / CHUNK) * CHUNK; x <= bounds.max.x; x += CHUNK) {
    for (let z = Math.floor(bounds.min.z / CHUNK) * CHUNK; z <= bounds.max.z; z += CHUNK) {
      points.push({ x, y, z });
    }
  }
  return points;
}

export function createTickingAreaLoader({ dimension, log, name = BUILD_AREA_NAME }) {
  function run(command) {
    try {
      return dimension.runCommand(command);
    } catch (error) {
      return { successCount: 0, error };
    }
  }

  function release() {
    run(`tickingarea remove ${name}`);
  }

  function request(bounds) {
    release();
    const { min, max } = bounds;
    const result = run(`tickingarea add ${min.x} ${min.y} ${min.z} ${max.x} ${max.y} ${max.z} ${name}`);
    if (!result?.successCount) {
      log?.warn(`Could not add ticking area ${name}: ${result?.error ?? 'no success'}`);
    }
  }

  function isReady(bounds) {
    try {
      return chunkProbePoints(bounds).every(point => dimension.isChunkLoaded(point));
    } catch {
      return false;
    }
  }

  return Object.freeze({ request, isReady, release });
}
