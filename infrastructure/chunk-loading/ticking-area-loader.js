// Loads one area with a named ticking area, and reports it ready only when every chunk it
// touches is loaded.
//
// Bedrock applies `tickingarea remove` at the end of the tick, so an `add` with the same name in
// the same tick can fail. A failed add is therefore retried on the next readiness check.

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
  let pendingAdd = null;
  let failedAdds = 0;

  function run(command) {
    try {
      return dimension.runCommand(command);
    } catch (error) {
      return { successCount: 0, error };
    }
  }

  function tryAdd() {
    const { min, max } = pendingAdd;
    const result = run(`tickingarea add ${min.x} ${min.y} ${min.z} ${max.x} ${max.y} ${max.z} ${name}`);
    if (result?.successCount) {
      pendingAdd = null;
      failedAdds = 0;
      return true;
    }
    failedAdds += 1;
    if (failedAdds === 20) {
      log?.warn(`Still cannot add ticking area ${name}: ${result?.error ?? 'no success'}`);
    }
    return false;
  }

  function release() {
    pendingAdd = null;
    run(`tickingarea remove ${name}`);
  }

  function request(bounds) {
    release();
    pendingAdd = bounds;
    tryAdd();
  }

  function isReady(bounds) {
    if (pendingAdd && !tryAdd()) {
      return false;
    }
    try {
      return chunkProbePoints(bounds).every(point => dimension.isChunkLoaded(point));
    } catch {
      return false;
    }
  }

  return Object.freeze({ request, isReady, release });
}
