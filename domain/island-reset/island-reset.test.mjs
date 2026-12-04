import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CHUNK_SIZE, ISLAND_MARGIN_CHUNKS, MAX_FILL_BLOCKS, TILE_CHUNKS,
  chunkClearing, chunkKey, chunkOf, purgeChunks, sameTile, slotChunkSquare, tileBoundsOf,
} from './purge-plan.js';
import { MAX_TOUCHED_CHUNKS, emptyTouchedArea, normalizeTouchedArea, touch } from './touched-area.js';
import { resolveDeath, resolveStartOver } from './retire-and-restart.js';
import {
  ARCHIVE_MS, PurgeState, createArchipelago, expireArchive, isCleared, isPurgeDue, markCleared,
  normalizeArchipelago, purgeDueAt, recordPurgeProgress, retire, withRetiredAt,
} from '../ownership/archipelago.js';
import { LOBBY_SLOT, SLOT_SPACING, slotAt, slotCenter } from '../island-grid/archipelago-slots.js';
import { START_OVER_COOLDOWN_MS, newProfile, normalizeProfile, ProfileState, startOver, startOverAvailableAt, startRun, upgradeMode } from '../players/player-profile.js';
import { PlayMode, DeathOutcome } from '../players/play-mode.js';

const NOW = 1_800_000_000_000;
const HEIGHT = { minY: -64, maxY: 319 };
const inSquare = (square, { cx, cz }) => cx >= square.min.cx && cx <= square.max.cx && cz >= square.min.cz && cz <= square.max.cz;

test('a slot square is 64 by 64 chunks and the lobby is never cleared', () => {
  const square = slotChunkSquare(3);
  assert.equal(square.max.cx - square.min.cx + 1, SLOT_SPACING / CHUNK_SIZE);
  assert.equal(square.max.cz - square.min.cz + 1, SLOT_SPACING / CHUNK_SIZE);
  const center = slotCenter(3);
  assert.ok(inSquare(square, { cx: chunkOf(center.x), cz: chunkOf(center.z) }));
  assert.throws(() => slotChunkSquare(LOBBY_SLOT), { code: 'lobby_slot' });
  assert.throws(() => slotChunkSquare(-1), { code: 'lobby_slot' });
});

test('clearing covers the islands with a margin, and every touched chunk with a ring', () => {
  const center = slotCenter(5);
  const islandBounds = [
    { min: { x: center.x - 10, z: center.z - 10 }, max: { x: center.x + 10, z: center.z + 10 } },
    { min: { x: center.x + 100, z: center.z - 4 }, max: { x: center.x + 120, z: center.z + 4 } },
  ];
  const chunks = purgeChunks({ slot: 5, islandBounds });
  const keys = new Set(chunks.map(chunk => chunkKey(chunk.cx, chunk.cz)));
  // One rectangle over all islands (bridges included) plus the margin.
  const spanX = chunkOf(center.x + 120) - chunkOf(center.x - 10) + 1 + 2 * ISLAND_MARGIN_CHUNKS;
  const spanZ = chunkOf(center.z + 10) - chunkOf(center.z - 10) + 1 + 2 * ISLAND_MARGIN_CHUNKS;
  assert.equal(chunks.length, spanX * spanZ);
  assert.ok(keys.has(chunkKey(chunkOf(center.x + 60), chunkOf(center.z))), 'between the islands');

  const far = { cx: chunkOf(center.x - 300), cz: chunkOf(center.z + 300) };
  const touched = touch(emptyTouchedArea(5), { x: center.x - 300, y: 70, z: center.z + 300 });
  const withTouched = purgeChunks({ slot: 5, islandBounds, touched });
  assert.equal(withTouched.length, chunks.length + 9, 'the touched chunk and its ring');
  assert.ok(withTouched.some(chunk => chunk.cx === far.cx - 1 && chunk.cz === far.cz + 1));
});

test('clearing never leaves the slot square, so neighbours and the lobby are safe', () => {
  const square = slotChunkSquare(1);
  const center = slotCenter(1);
  const edge = { x: center.x + SLOT_SPACING / 2 - 1, y: 70, z: center.z };
  const touched = touch(emptyTouchedArea(1), edge);
  const islandBounds = [{ min: { x: center.x - 600, z: center.z - 600 }, max: { x: center.x + 600, z: center.z + 600 } }];
  const chunks = purgeChunks({ slot: 1, islandBounds, touched });
  assert.equal(chunks.length, (SLOT_SPACING / CHUNK_SIZE) ** 2, 'clamped to the whole square');
  for (const chunk of chunks) {
    assert.ok(inSquare(square, chunk), `${chunk.cx},${chunk.cz} outside slot 1`);
    assert.equal(slotAt({ x: chunk.cx * CHUNK_SIZE + 8, z: chunk.cz * CHUNK_SIZE + 8 }), 1);
  }
  const everything = purgeChunks({ slot: 1, touched: normalizeTouchedArea({ slot: 1, all: true }) });
  assert.equal(everything.length, (SLOT_SPACING / CHUNK_SIZE) ** 2);
});

test('chunks are ordered tile by tile, and each tile loads as one 8 by 8 area', () => {
  const center = slotCenter(2);
  const chunks = purgeChunks({ slot: 2, islandBounds: [{ min: { x: center.x - 200, z: center.z - 200 }, max: { x: center.x + 200, z: center.z + 200 } }] });
  let tileChanges = 0;
  for (let index = 1; index < chunks.length; index += 1) {
    if (!sameTile(chunks[index - 1], chunks[index])) {
      tileChanges += 1;
    }
  }
  const tiles = new Set(chunks.map(chunk => `${Math.floor(chunk.cx / TILE_CHUNKS)},${Math.floor(chunk.cz / TILE_CHUNKS)}`));
  assert.equal(tileChanges, tiles.size - 1, 'each tile is visited once');
  const bounds = tileBoundsOf(chunks[0], HEIGHT);
  assert.equal(bounds.max.x - bounds.min.x + 1, TILE_CHUNKS * CHUNK_SIZE);
  assert.equal(bounds.min.y, HEIGHT.minY);
  assert.equal(bounds.max.y, HEIGHT.maxY);
  assert.ok(bounds.min.x <= chunks[0].cx * CHUNK_SIZE && bounds.max.x >= chunks[0].cx * CHUNK_SIZE + 15);
});

test('one chunk clears from the bottom of the world to the top in fills Bedrock accepts', () => {
  const { fills, volume } = chunkClearing({ cx: -3, cz: 7 }, HEIGHT);
  let covered = 0;
  let nextY = HEIGHT.minY;
  for (const fill of fills) {
    const size = (fill.to.x - fill.from.x + 1) * (fill.to.y - fill.from.y + 1) * (fill.to.z - fill.from.z + 1);
    assert.ok(size <= MAX_FILL_BLOCKS, `fill of ${size}`);
    assert.equal(fill.block, 'minecraft:air');
    assert.equal(fill.from.y, nextY);
    assert.equal(fill.from.x, -48);
    assert.equal(fill.to.z, 7 * 16 + 15);
    nextY = fill.to.y + 1;
    covered += size;
  }
  assert.equal(nextY, HEIGHT.maxY + 1);
  assert.equal(covered, 16 * 16 * (HEIGHT.maxY - HEIGHT.minY + 1));
  assert.deepEqual(volume.min, { x: -48, y: -64, z: 112 });
});

test('a touched area lists each chunk once and becomes the whole square past its limit', () => {
  const area = emptyTouchedArea(4);
  const once = touch(area, { x: 5, y: 70, z: 5 });
  assert.deepEqual(once.chunks, ['0,0']);
  assert.equal(touch(once, { x: 9, y: 80, z: 15 }), once, 'same chunk, same area');
  const big = normalizeTouchedArea({ slot: 4, chunks: Array.from({ length: MAX_TOUCHED_CHUNKS + 1 }, (_, index) => `${index},0`) });
  assert.equal(big.all, true);
  assert.equal(touch(big, { x: 1, y: 1, z: 1 }), big);
  assert.throws(() => normalizeTouchedArea({ slot: 0 }), { code: 'invalid_slot' });
  assert.deepEqual(normalizeTouchedArea({ slot: 4, chunks: ['1,2', 'junk', '1,2'] }).chunks, ['1,2']);
});

test('retired islands wait seven days, then clear once and stay cleared', () => {
  const active = createArchipelago({ slot: 6, ownerId: 'p', ownerName: 'Pat', seed: 1, createdDay: 0 });
  assert.throws(() => recordPurgeProgress(active, 0), { code: 'not_retired' });
  assert.throws(() => markCleared(active), { code: 'not_retired' });
  assert.equal(isPurgeDue(active, NOW + ARCHIVE_MS * 10), false);

  const retired = retire(active, NOW);
  assert.equal(retired.retiredAt, NOW);
  assert.equal(retire(retired, NOW + 5), retired, 'retiring twice keeps the first time');
  assert.equal(purgeDueAt(retired), NOW + ARCHIVE_MS);
  assert.equal(isPurgeDue(retired, NOW + ARCHIVE_MS - 1), false);
  assert.equal(isPurgeDue(retired, NOW + ARCHIVE_MS), true);

  const clearing = recordPurgeProgress(retired, 12);
  assert.deepEqual(clearing.purge, { state: PurgeState.CLEARING, index: 12 });
  const roundTrip = normalizeArchipelago(JSON.parse(JSON.stringify(clearing)));
  assert.deepEqual(roundTrip.purge, clearing.purge);
  assert.equal(roundTrip.retiredAt, NOW);

  const cleared = markCleared(clearing);
  assert.equal(isCleared(cleared), true);
  assert.equal(isPurgeDue(cleared, NOW + ARCHIVE_MS * 2), false);
  assert.equal(expireArchive(cleared, NOW), cleared);
});

test('islands retired before retirement times existed start their seven days when first seen', () => {
  const legacy = normalizeArchipelago({ ...createArchipelago({ slot: 7, ownerId: 'p', ownerName: 'Pat', seed: 2, createdDay: 0 }), retired: true });
  assert.equal(legacy.retiredAt, null);
  assert.equal(isPurgeDue(legacy, NOW), false);
  const stamped = withRetiredAt(legacy, NOW);
  assert.equal(stamped.retiredAt, NOW);
  assert.equal(withRetiredAt(stamped, NOW + 1), stamped);
  assert.equal(isPurgeDue(expireArchive(stamped, NOW), NOW), true);
});

test('Start Over needs an active run and is allowed once a day', () => {
  const fresh = newProfile({ playerId: 'p', name: 'Pat' });
  assert.throws(() => startOver(fresh, NOW), { code: 'no_active_run' });
  const running = startRun(fresh, { slot: 3, mode: PlayMode.SURVIVAL, day: 1 });
  const first = startOver(running, NOW);
  assert.equal(first.retiredSlot, 3);
  assert.equal(first.profile.state, ProfileState.NEEDS_START);
  assert.equal(first.profile.startOvers, 1);
  assert.equal(startOverAvailableAt(first.profile, NOW + 1), NOW + START_OVER_COOLDOWN_MS);

  const again = startRun(first.profile, { slot: 9, mode: PlayMode.SURVIVAL, day: 2 });
  assert.throws(() => startOver(again, NOW + START_OVER_COOLDOWN_MS - 60_000), { code: 'start_over_cooldown', message: /about 1 hour/ });
  assert.throws(() => startOver(again, NOW + 60_000), { message: /about 24 hours/ });
  assert.equal(startOver(again, NOW + START_OVER_COOLDOWN_MS).profile.startOvers, 2);

  const hardcore = upgradeMode(startRun(newProfile({ playerId: 'h', name: 'Hal' }), { slot: 4, mode: PlayMode.SURVIVAL, day: 1 }), PlayMode.HARDCORE, 2);
  assert.equal(startOver(hardcore, NOW).profile.state, ProfileState.NEEDS_START, 'Hardcore players can start over too');
  const saved = normalizeProfile(JSON.parse(JSON.stringify(first.profile)));
  assert.equal(saved.lastStartOverAt, NOW);
});

test('Start Over and a Hardcore death retire only the player\'s own islands, with the time', () => {
  const profile = startRun(newProfile({ playerId: 'p', name: 'Pat' }), { slot: 3, mode: PlayMode.SURVIVAL, day: 1 });
  const own = createArchipelago({ slot: 3, ownerId: 'p', ownerName: 'Pat', seed: 1, createdDay: 1 });
  const result = resolveStartOver(profile, own, NOW);
  assert.equal(result.archipelago.retired, true);
  assert.equal(result.archipelago.retiredAt, NOW);
  const other = createArchipelago({ slot: 8, ownerId: 'q', ownerName: 'Quin', seed: 1, createdDay: 1 });
  assert.equal(resolveStartOver(profile, other, NOW).archipelago, other);

  const hardcore = upgradeMode(profile, PlayMode.HARDCORE, 2);
  const death = resolveDeath(hardcore, own, NOW + 5);
  assert.equal(death.outcome, DeathOutcome.RETIRE_AND_RESTART);
  assert.equal(death.archipelago.retiredAt, NOW + 5);
  assert.equal(resolveDeath(profile, own, NOW).archipelago, own, 'Survival deaths retire nothing');
});
