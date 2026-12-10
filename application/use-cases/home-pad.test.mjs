import test from 'node:test';
import assert from 'node:assert/strict';

import { LANDING_TIMEOUT_TICKS, LandingResult, createLandingQueue } from '../services/landing-queue.js';
import { HomeLanding, createHomeLanding } from './home-pad/home-landing.js';
import { homeSpawnOf } from '../services/archipelago-geometry.js';
import { PAD_BLOCK, padUnder } from '../../domain/islands/home-pad.js';
import { createArchipelago, markBuilt, withPad } from '../../domain/ownership/archipelago.js';

const M = id => `minecraft:${id}`;

// Grass ground round `centre` at its level, air above; `unloaded` until the area loader is ready.
function fakeWorld(centre, { loaded = true } = {}) {
  const blocks = new Map();
  const key = ({ x, y, z }) => `${x},${y},${z}`;
  for (let dx = -10; dx <= 10; dx += 1) {
    for (let dz = -10; dz <= 10; dz += 1) {
      blocks.set(key({ x: centre.x + dx, y: centre.y, z: centre.z + dz }), M('grass_block'));
    }
  }
  const state = { loaded, requested: [], released: 0 };
  return {
    state,
    set: (position, id) => blocks.set(key(position), id),
    get: position => blocks.get(key(position)) ?? M('air'),
    blockReader: { typeAt: position => (state.loaded ? blocks.get(key(position)) ?? M('air') : null) },
    blockWriter: { apply: step => { blocks.set(key(step.at), step.block); return 'ok'; } },
    areaLoader: {
      request: bounds => state.requested.push(bounds),
      isReady: () => state.loaded,
      release: () => { state.released += 1; },
    },
  };
}

function queueFor(world) {
  let tick = 0;
  const queue = createLandingQueue({ areaLoader: world.areaLoader, blockReader: world.blockReader, now: () => tick });
  return { queue, run: (ticks = 1) => { for (let index = 0; index < ticks; index += 1) { tick += 1; queue.tick(); } } };
}

const PAD = { x: 40, y: 64, z: 40 };

test('landing queue: a loaded pad lands at once, with no ticking area', () => {
  const world = fakeWorld(PAD);
  const { queue, run } = queueFor(world);
  const results = [];
  queue.request({ key: 'p', pad: PAD, done: result => results.push(result) });
  assert.equal(results.length, 0, 'never from inside request');
  run();
  assert.deepEqual(results, [{ status: LandingResult.FOUND, floor: PAD, onPad: true }]);
  assert.deepEqual(world.state.requested, []);
  assert.equal(queue.pending(), 0);
});

test('landing queue: a far pad loads its area first, then lands, then lets the area go', () => {
  const world = fakeWorld(PAD, { loaded: false });
  const { queue, run } = queueFor(world);
  const results = [];
  queue.request({ key: 'p', pad: PAD, done: result => results.push(result) });
  run(3);
  assert.equal(results.length, 0, 'nobody moves while the blocks are unknown');
  assert.equal(world.state.requested.length, 1);
  world.state.loaded = true;
  run();
  assert.equal(results[0].status, LandingResult.FOUND);
  assert.equal(world.state.released, 1);

  // An island that never loads gives up rather than waiting for ever.
  world.state.loaded = false;
  queue.request({ key: 'p', pad: PAD, done: result => results.push(result) });
  run(LANDING_TIMEOUT_TICKS + 2);
  assert.deepEqual(results.at(-1), { status: LandingResult.TIMEOUT });
  assert.equal(world.state.released, 2);
});

test('landing queue: one landing per player, the latest wins; a player who leaves is dropped', () => {
  const world = fakeWorld(PAD);
  const { queue, run } = queueFor(world);
  const results = [];
  queue.request({ key: 'p', pad: PAD, done: () => results.push('first') });
  queue.request({ key: 'p', pad: PAD, done: () => results.push('second') });
  queue.request({ key: 'q', pad: PAD, done: () => results.push('other') });
  assert.equal(queue.cancel('q'), true);
  run(3);
  assert.deepEqual(results, ['second']);
});

function homeFixture({ pad = null } = {}) {
  let archipelago = markBuilt(createArchipelago({ slot: 3, ownerId: 'p', ownerName: 'Pat', seed: 21, createdDay: 0 }), 'home');
  if (pad) {
    archipelago = withPad(archipelago, pad);
  }
  const planned = padUnder(homeSpawnOf(archipelago));
  const world = fakeWorld(planned);
  const saved = new Map([[archipelago.slot, archipelago]]);
  const archipelagos = { get: slot => saved.get(slot) ?? null, save: value => saved.set(value.slot, value), listUnfinished: () => [] };
  const { queue, run } = queueFor(world);
  const home = createHomeLanding({ archipelagos, blockReader: world.blockReader, blockWriter: world.blockWriter }, { landing: queue });
  const land = () => {
    let outcome = null;
    home.land({ playerId: 'p', slot: 3, done: result => { outcome = result; } });
    run();
    return outcome;
  };
  return { world, planned, land, archipelago: () => saved.get(3), home };
}

test('an island built before pads gets its pad under the spawn on the first landing, when that spot is clear', () => {
  const { world, planned, land, archipelago } = homeFixture();
  assert.equal(archipelago().pad, null);
  const result = land();
  assert.equal(result.outcome, HomeLanding.ON_PAD);
  assert.equal(result.padPlaced, true);
  assert.deepEqual(result.spot, { x: planned.x + 0.5, y: planned.y + 1, z: planned.z + 0.5 });
  assert.equal(world.get(planned), PAD_BLOCK);
  assert.deepEqual(archipelago().pad, planned);
  assert.equal(land().padPlaced, false, 'placed once');
});

test('a cobblestone generator on the spawn: the pad goes on the nearest safe spot instead, never into the lava', () => {
  // Gumdum, 2026-12-10: "When I use the 'Go Home' button I warp into my cobblestone generator".
  const { world, planned, land, archipelago } = homeFixture();
  const above = { ...planned, y: planned.y + 1 };
  world.set(above, M('lava'));
  world.set({ ...above, x: above.x + 1 }, M('cobblestone'));
  world.set({ ...above, x: above.x - 1 }, M('water'));
  const result = land();
  assert.equal(result.outcome, HomeLanding.NEW_PAD);
  const pad = archipelago().pad;
  assert.ok(pad && !(pad.x === planned.x && pad.z === planned.z && pad.y === planned.y));
  assert.equal(world.get(pad), PAD_BLOCK);
  assert.deepEqual(result.spot, { x: pad.x + 0.5, y: pad.y + 1, z: pad.z + 0.5 });
  assert.equal(world.get(planned), M('grass_block'), 'the generator is left as it is');
});

test('a recorded pad that is covered: land beside it and say so, without moving the pad', () => {
  const { world, planned, land, archipelago } = homeFixture({ pad: null });
  land();
  world.set({ ...planned, y: planned.y + 1 }, M('oak_planks'));
  const result = land();
  assert.equal(result.outcome, HomeLanding.BESIDE_PAD);
  assert.equal(result.padPlaced, false);
  assert.deepEqual(archipelago().pad, planned, 'the pad stays put');
});

test('a pad never replaces a block a player would miss, and nowhere safe means nobody moves', () => {
  const { world, planned, land, archipelago } = homeFixture();
  world.set(planned, M('diamond_block'));
  const result = land();
  assert.equal(result.outcome, HomeLanding.ON_PAD, 'still a safe place to land');
  assert.equal(world.get(planned), M('diamond_block'));
  assert.equal(archipelago().pad, null, 'tried again next time');

  const buried = homeFixture();
  for (let dx = -8; dx <= 8; dx += 1) {
    for (let dz = -8; dz <= 8; dz += 1) {
      for (let dy = 1; dy <= 8; dy += 1) {
        buried.world.set({ x: buried.planned.x + dx, y: buried.planned.y + dy, z: buried.planned.z + dz }, M('stone'));
      }
    }
  }
  const none = buried.land();
  assert.equal(none.outcome, HomeLanding.NONE);
  assert.equal(none.spot, undefined);
});
