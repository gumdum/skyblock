import test from 'node:test';
import assert from 'node:assert/strict';

import { createTickingAreaLoader } from './ticking-area-loader.js';

const AREA = { min: { x: -16, y: 0, z: -16 }, max: { x: 15, y: 0, z: 15 } };

function fakeDimension({ failAdds = 0, loaded = () => true } = {}) {
  const commands = [];
  let adds = 0;
  return {
    commands,
    runCommand(command) {
      commands.push(command);
      if (command.startsWith('tickingarea add')) {
        adds += 1;
        return { successCount: adds > failAdds ? 1 : 0 };
      }
      return { successCount: 1 };
    },
    isChunkLoaded: loaded,
  };
}

test('removes any old area before adding the new one', () => {
  const dimension = fakeDimension();
  createTickingAreaLoader({ dimension, name: 'skyblock_spawn' }).request(AREA);
  assert.deepEqual(dimension.commands, ['tickingarea remove skyblock_spawn', 'tickingarea add -16 0 -16 15 0 15 skyblock_spawn']);
});

test('a failed add (same-tick removal) is retried on the next readiness check', () => {
  const dimension = fakeDimension({ failAdds: 1 });
  const loader = createTickingAreaLoader({ dimension, name: 'skyblock_spawn' });
  loader.request(AREA);
  assert.equal(loader.isReady(AREA), true, 'second add succeeds and chunks are loaded');
  assert.equal(dimension.commands.filter(command => command.startsWith('tickingarea add')).length, 2);
  loader.isReady(AREA);
  assert.equal(dimension.commands.filter(command => command.startsWith('tickingarea add')).length, 2, 'no further adds once it worked');
});

test('ready only when every chunk the bounds touch is loaded', () => {
  const probed = [];
  const dimension = fakeDimension({ loaded: point => { probed.push(point); return point.x < 0; } });
  const loader = createTickingAreaLoader({ dimension });
  loader.request(AREA);
  assert.equal(loader.isReady(AREA), false);
  assert.deepEqual(new Set(probed.map(point => `${point.x},${point.z}`)), new Set(['-16,-16', '-16,0', '0,-16', '0,0'].slice(0, probed.length)));
});

test('release forgets a pending add', () => {
  const dimension = fakeDimension({ failAdds: 5 });
  const loader = createTickingAreaLoader({ dimension });
  loader.request(AREA);
  loader.release();
  assert.equal(loader.isReady(AREA), true);
  assert.equal(dimension.commands.filter(command => command.startsWith('tickingarea add')).length, 1);
});
