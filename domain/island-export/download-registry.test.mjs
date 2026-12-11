import test from 'node:test';
import assert from 'node:assert/strict';

import {
  applyReport, emptyRegistry, expire, nextToBuild, normalizeRegistry, publishedDocument, settleBuild, snapshotForDay,
  DownloadStatus, FailureReason, MAX_FILE_BYTES, RETENTION_GRACE_MS, SCHEMA_VERSION,
} from './download-registry.js';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const T = Date.UTC(2026, 11, 10, 17, 40, 0);
const hash = n => n.toString(16).padStart(64, '0');
const FILE = { name: '934ac9290023fc10-1c671b608f716965.mcworld', bytes: 18734592, sha256: 'f'.repeat(64) };
const made = (n, extra = {}) => ({
  event: 'island_download', codeSha256: hash(n), requesterId: '-1', requesterName: 'Pat', ownerId: '-1', ownerName: 'Pat',
  mode: 'hardcore', day: '2026-12-09', createdAt: T, expiresAt: T + DAY, ...extra,
});
const cancel = n => ({ event: 'island_download_cancel', codeSha256: hash(n), requesterId: '-1', at: T });
const apply = (registry, ...reports) => reports.reduce((current, report) => applyReport(current, report, T).registry, registry);

test('a new code waits to be built, and a line seen twice is one code', () => {
  const registry = apply(emptyRegistry(), made(1), made(1));
  assert.equal(registry.entries.length, 1);
  assert.equal(registry.entries[0].status, DownloadStatus.BUILDING);
  assert.equal(nextToBuild(registry).codeSha256, hash(1));
});

test('a new code replaces the requester\'s last one and its file goes; others keep theirs', () => {
  let registry = apply(emptyRegistry(), made(1), made(2, { requesterId: '-2', requesterName: 'Sam' }));
  registry = settleBuild(registry, hash(1), { file: FILE }).registry;
  const { registry: next, removed } = applyReport(registry, made(3, { createdAt: T + HOUR, expiresAt: T + HOUR + DAY }), T + HOUR);
  assert.deepEqual(removed.map(entry => entry.codeSha256), [hash(1)]);
  assert.equal(removed[0].file.name, FILE.name);
  assert.deepEqual(next.entries.map(entry => entry.codeSha256), [hash(2), hash(3)]);
  // The replaced code never comes back, even when its line is read again.
  assert.equal(applyReport(next, made(1), T + HOUR).registry, next);
});

test('a withdrawn code goes at once, and a cancel for an unknown code changes nothing', () => {
  const registry = apply(emptyRegistry(), made(1));
  const { registry: next, removed } = applyReport(registry, cancel(1), T);
  assert.equal(next.entries.length, 0);
  assert.equal(removed.length, 1);
  assert.equal(applyReport(next, made(1), T).registry, next, 'its doubled line does not bring it back');
  assert.equal(applyReport(registry, cancel(9), T).registry, registry);
});

test('lines that are not usable codes are ignored', () => {
  const empty = emptyRegistry();
  for (const bad of [
    made(1, { codeSha256: 'K7QF-M2XP' }), made(1, { mode: 'creative' }), made(1, { day: 'yesterday' }),
    made(1, { ownerName: ' Pat' }), made(1, { requesterId: '' }), made(1, { expiresAt: T + 2 * DAY }),
    { event: 'death', codeSha256: hash(1) },
  ]) {
    assert.equal(applyReport(empty, bad, T).registry, empty);
  }
  // A line from long ago, read again after a restart, is past keeping.
  assert.equal(applyReport(empty, made(1), T + DAY + RETENTION_GRACE_MS).registry, empty);
});

test('a build ends ready with its file, or failed with a reason; a file over 1 GiB fails', () => {
  const registry = apply(emptyRegistry(), made(1), made(2, { requesterId: '-2' }), made(3, { requesterId: '-3' }));
  let next = settleBuild(registry, hash(1), { file: FILE }).registry;
  next = settleBuild(next, hash(2), { failure: FailureReason.OWNER_NOT_FOUND }).registry;
  const big = settleBuild(next, hash(3), { file: { ...FILE, name: `${'a'.repeat(32)}.mcworld`, bytes: MAX_FILE_BYTES + 1 } });
  assert.equal(big.orphan, true, 'the oversized file is deleted');
  const [ready, failed, tooBig] = big.registry.entries;
  assert.deepEqual([ready.status, ready.file.name], [DownloadStatus.READY, FILE.name]);
  assert.deepEqual([failed.status, failed.failure], [DownloadStatus.FAILED, FailureReason.OWNER_NOT_FOUND]);
  assert.deepEqual([tooBig.status, tooBig.failure], [DownloadStatus.FAILED, FailureReason.BUILD_FAILED]);
  assert.equal(nextToBuild(big.registry), null);
});

test('a file built for a code withdrawn meanwhile is an orphan', () => {
  const registry = applyReport(apply(emptyRegistry(), made(1)), cancel(1), T).registry;
  const result = settleBuild(registry, hash(1), { file: FILE });
  assert.equal(result.orphan, true);
  assert.equal(result.registry, registry);
});

test('a code is kept until an hour after it expires, then it and its file go', () => {
  let registry = apply(emptyRegistry(), made(1), made(2, { requesterId: '-2' }));
  registry = settleBuild(registry, hash(1), { file: FILE }).registry;
  registry = settleBuild(registry, hash(2), { failure: FailureReason.SNAPSHOT_MISSING }).registry;
  const atExpiry = expire(registry, T + DAY);
  assert.equal(atExpiry.registry.entries.length, 2, 'still listed through the grace');
  const after = expire(registry, T + DAY + RETENTION_GRACE_MS);
  assert.equal(after.registry.entries.length, 0);
  assert.deepEqual(after.removed.map(entry => entry.file?.name ?? null), [FILE.name, null]);
});

test('tombstones last until their code would have gone, then are dropped', () => {
  const registry = applyReport(apply(emptyRegistry(), made(1)), cancel(1), T).registry;
  assert.equal(registry.tombstones.length, 1);
  assert.equal(expire(registry, T + DAY + RETENTION_GRACE_MS - 1).registry.tombstones.length, 1);
  assert.equal(expire(registry, T + DAY + RETENTION_GRACE_MS).registry.tombstones.length, 0);
});

test('a code is built from the last copy taken on its UTC day', () => {
  const snapshots = [
    { id: '20261209T090000Z', takenAt: Date.UTC(2026, 11, 9, 9) },
    { id: '20261210T010932Z', takenAt: Date.UTC(2026, 11, 10, 1, 9, 32) },
    { id: '20261210T090000Z', takenAt: Date.UTC(2026, 11, 10, 9) },
  ];
  assert.equal(snapshotForDay(snapshots, '2026-12-10').id, '20261210T090000Z');
  assert.equal(snapshotForDay(snapshots, '2026-12-09').id, '20261209T090000Z');
  assert.equal(snapshotForDay(snapshots, '2026-12-03'), null);
});

test('the published document has the contract\'s fields only: hashes, states, and file facts', () => {
  let registry = apply(emptyRegistry(), made(1), made(2, { requesterId: '-2', requesterName: 'Sam', mode: 'survival', day: '2026-12-10', createdAt: T + 1500, expiresAt: T + 1500 + DAY }));
  registry = settleBuild(registry, hash(1), { file: FILE }).registry;
  const document = publishedDocument(registry, Date.UTC(2026, 11, 10, 18, 5, 0, 750));
  assert.equal(document.schema_version, SCHEMA_VERSION);
  assert.equal(document.generated_at, '2026-12-10T18:05:00Z');
  assert.deepEqual(document.downloads[0], {
    code_sha256: hash(1), status: 'ready', owner_gamertag: 'Pat', mode: 'hardcore', snapshot_day: '2026-12-09',
    created_at: '2026-12-10T17:40:00Z', expires_at: '2026-12-11T17:40:00Z', file: FILE, failure: null,
  });
  const building = document.downloads[1];
  assert.deepEqual([building.status, building.file, building.failure, building.created_at, building.expires_at],
    ['building', null, null, '2026-12-10T17:40:01Z', '2026-12-11T17:40:01Z']);
  const text = JSON.stringify(document);
  for (const secret of ['"-1"', '"-2"', 'Sam', 'requester', 'ownerId', 'player']) {
    assert.ok(!text.includes(secret), `no ${secret}`);
  }
});

test('the document is never dated before a code it lists was made', () => {
  const registry = apply(emptyRegistry(), made(1, { createdAt: T + 1000, expiresAt: T + 1000 + DAY }));
  assert.equal(publishedDocument(registry, T).generated_at, '2026-12-10T17:40:01Z');
  assert.equal(publishedDocument(emptyRegistry(), T).generated_at, '2026-12-10T17:40:00Z');
});

test('a saved list reads back the same, and damaged entries are dropped', () => {
  let registry = apply(emptyRegistry(), made(1), made(2, { requesterId: '-2' }));
  registry = settleBuild(registry, hash(1), { file: FILE }).registry;
  registry = applyReport(registry, cancel(2), T).registry;
  assert.deepEqual(normalizeRegistry(JSON.parse(JSON.stringify(registry))), registry);
  const damaged = normalizeRegistry({ entries: [{ codeSha256: 'x' }, { ...registry.entries[0], status: 'ready', file: { name: '../x' } }], tombstones: [{}] });
  assert.equal(damaged.entries[0].status, DownloadStatus.BUILDING, 'a ready entry without a good file is built again');
  assert.equal(damaged.entries.length, 1);
  assert.equal(damaged.tombstones.length, 0);
});
