// The exporter's list of download codes: what the Realm Book page asked for (download-request.js),
// what has been built, and what the website may hand over. The server's exporter keeps it; it
// publishes the list to gumdum.com as the skyblock-island-downloads-v1 document.
//
// Codes travel only as the SHA-256 of their normalized form. A requester has at most one code: a
// new one replaces the last, and a withdrawn code goes at once. Each code is kept until an hour
// after it expires, so a download already started can finish, then its file and entry go
// (Gumdum, 2026-12-11).
import { DownloadMode } from './export-plan.js';
import { CODE_LIFETIME_MS } from './download-request.js';

export const SCHEMA_VERSION = 'skyblock-island-downloads-v1';
export const RETENTION_GRACE_MS = 60 * 60 * 1000;
export const MAX_FILE_BYTES = 1024 * 1024 * 1024;
export const MAX_DOWNLOADS = 5000;

export const DownloadStatus = Object.freeze({ BUILDING: 'building', READY: 'ready', FAILED: 'failed' });
export const FailureReason = Object.freeze({
  SNAPSHOT_MISSING: 'snapshot_missing',
  OWNER_NOT_FOUND: 'owner_not_found',
  BUILD_FAILED: 'build_failed',
});

const MODES = new Set(Object.values(DownloadMode));
const STATUSES = new Set(Object.values(DownloadStatus));
const REASONS = new Set(Object.values(FailureReason));
const HASH = /^[0-9a-f]{64}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const FILE_NAME = /^[a-z0-9][a-z0-9-]{15,63}\.mcworld$/;
const isGamertag = name => typeof name === 'string' && name.length >= 1 && name.length <= 64 && name === name.trim() && !/[\u0000-\u001f\u007f]/.test(name);

export const emptyRegistry = () => Object.freeze({ entries: Object.freeze([]), tombstones: Object.freeze([]) });

function normalizeFile(file) {
  return file && FILE_NAME.test(file.name) && Number.isInteger(file.bytes) && file.bytes >= 1 && file.bytes <= MAX_FILE_BYTES && HASH.test(file.sha256)
    ? Object.freeze({ name: file.name, bytes: file.bytes, sha256: file.sha256 })
    : null;
}

function normalizeEntry(source) {
  const entry = source && typeof source === 'object' ? source : {};
  if (!HASH.test(entry.codeSha256) || !String(entry.requesterId ?? '').trim() || !isGamertag(entry.ownerName)
    || !MODES.has(entry.mode) || !DAY.test(entry.day) || !Number.isFinite(entry.createdAt) || !Number.isFinite(entry.expiresAt)) {
    return null;
  }
  const file = normalizeFile(entry.file);
  const reason = REASONS.has(entry.failure) ? entry.failure : null;
  const status = STATUSES.has(entry.status) ? entry.status : DownloadStatus.BUILDING;
  const settled = status === DownloadStatus.READY && file ? DownloadStatus.READY
    : status === DownloadStatus.FAILED && reason ? DownloadStatus.FAILED : DownloadStatus.BUILDING;
  return Object.freeze({
    codeSha256: entry.codeSha256,
    requesterId: String(entry.requesterId).trim(),
    ownerId: String(entry.ownerId ?? '').trim(),
    ownerName: entry.ownerName,
    mode: entry.mode,
    day: entry.day,
    createdAt: entry.createdAt,
    expiresAt: entry.expiresAt,
    status: settled,
    file: settled === DownloadStatus.READY ? file : null,
    failure: settled === DownloadStatus.FAILED ? reason : null,
  });
}

export function normalizeRegistry(source) {
  const entries = (Array.isArray(source?.entries) ? source.entries : []).map(normalizeEntry).filter(Boolean);
  const tombstones = (Array.isArray(source?.tombstones) ? source.tombstones : [])
    .filter(stone => HASH.test(stone?.codeSha256) && Number.isFinite(stone.until))
    .map(stone => Object.freeze({ codeSha256: stone.codeSha256, until: stone.until }));
  return Object.freeze({ entries: Object.freeze(entries), tombstones: Object.freeze(tombstones) });
}

const known = (registry, codeSha256) => registry.entries.some(entry => entry.codeSha256 === codeSha256)
  || registry.tombstones.some(stone => stone.codeSha256 === codeSha256);
const tombstoneOf = entry => Object.freeze({ codeSha256: entry.codeSha256, until: entry.expiresAt + RETENTION_GRACE_MS });
const freeze = (entries, tombstones) => Object.freeze({ entries: Object.freeze(entries), tombstones: Object.freeze(tombstones) });

// One report line from the Realm Book page, with its code already hashed. A line seen before
// (the server log shows each line twice), or one for a code already gone, changes nothing.
// Returns the registry and the entries it removed (whose files are to be deleted).
export function applyReport(registry, report, now) {
  const unchanged = Object.freeze({ registry, removed: Object.freeze([]) });
  if (report?.event === 'island_download_cancel') {
    if (!HASH.test(report.codeSha256)) {
      return unchanged;
    }
    const gone = registry.entries.filter(entry => entry.codeSha256 === report.codeSha256);
    if (!gone.length) {
      return unchanged;
    }
    return Object.freeze({
      registry: freeze(registry.entries.filter(entry => !gone.includes(entry)), [...registry.tombstones, ...gone.map(tombstoneOf)]),
      removed: Object.freeze(gone),
    });
  }
  if (report?.event !== 'island_download') {
    return unchanged;
  }
  const entry = normalizeEntry({ ...report, status: DownloadStatus.BUILDING, file: null, failure: null });
  if (!entry || entry.expiresAt - entry.createdAt !== CODE_LIFETIME_MS || entry.expiresAt + RETENTION_GRACE_MS <= now || known(registry, entry.codeSha256)) {
    return unchanged;
  }
  const replaced = registry.entries.filter(existing => existing.requesterId === entry.requesterId);
  return Object.freeze({
    registry: freeze([...registry.entries.filter(existing => !replaced.includes(existing)), entry], [...registry.tombstones, ...replaced.map(tombstoneOf)]),
    removed: Object.freeze(replaced),
  });
}

// The next code waiting for its file, oldest first, or null.
export function nextToBuild(registry) {
  return [...registry.entries].filter(entry => entry.status === DownloadStatus.BUILDING).sort((a, b) => a.createdAt - b.createdAt)[0] ?? null;
}

// A build finished. `file` is { name, bytes, sha256 }, or `failure` is a FailureReason. A file over
// the cap is a failed build. When the code was withdrawn or replaced meanwhile, `orphan` is true and
// the new file is to be deleted.
export function settleBuild(registry, codeSha256, { file = null, failure = null } = {}) {
  const entry = registry.entries.find(candidate => candidate.codeSha256 === codeSha256 && candidate.status === DownloadStatus.BUILDING);
  if (!entry) {
    return Object.freeze({ registry, orphan: Boolean(file) });
  }
  const good = normalizeFile(file);
  const settled = good
    ? { ...entry, status: DownloadStatus.READY, file: good, failure: null }
    : { ...entry, status: DownloadStatus.FAILED, file: null, failure: REASONS.has(failure) ? failure : FailureReason.BUILD_FAILED };
  return Object.freeze({
    registry: freeze(registry.entries.map(candidate => (candidate === entry ? Object.freeze(settled) : candidate)), [...registry.tombstones]),
    orphan: Boolean(file) && !good,
  });
}

// Drops every code an hour past its expiry, and tombstones no longer needed. Returns the registry
// and the entries removed (whose files are to be deleted).
export function expire(registry, now) {
  const gone = registry.entries.filter(entry => entry.expiresAt + RETENTION_GRACE_MS <= now);
  const tombstones = registry.tombstones.filter(stone => stone.until > now);
  if (!gone.length && tombstones.length === registry.tombstones.length) {
    return Object.freeze({ registry, removed: Object.freeze([]) });
  }
  return Object.freeze({ registry: freeze(registry.entries.filter(entry => !gone.includes(entry)), tombstones), removed: Object.freeze(gone) });
}

// The nightly copy a code asked for: the last one taken on its UTC day, or null when none is kept.
// snapshots: [{ id, takenAt }].
export function snapshotForDay(snapshots, day) {
  return [...(snapshots ?? [])]
    .filter(snapshot => Number.isFinite(snapshot?.takenAt) && new Date(snapshot.takenAt).toISOString().slice(0, 10) === day)
    .sort((a, b) => b.takenAt - a.takenAt)[0] ?? null;
}

const stamp = time => `${new Date(Math.floor(time / 1000) * 1000).toISOString().slice(0, 19)}Z`;

// The skyblock-island-downloads-v1 document: hashes, states, and file facts only. Never a plain
// code, a player id, or the requester's name. It is never dated before a code it lists was made.
export function publishedDocument(registry, now) {
  const downloads = [...registry.entries]
    .sort((a, b) => a.createdAt - b.createdAt)
    .slice(-MAX_DOWNLOADS)
    .map(entry => ({
      code_sha256: entry.codeSha256,
      status: entry.status,
      owner_gamertag: entry.ownerName,
      mode: entry.mode,
      snapshot_day: entry.day,
      created_at: stamp(entry.createdAt),
      expires_at: stamp(entry.createdAt + CODE_LIFETIME_MS),
      file: entry.file ? { name: entry.file.name, bytes: entry.file.bytes, sha256: entry.file.sha256 } : null,
      failure: entry.failure ? { reason: entry.failure } : null,
    }));
  const generated = Math.max(now, ...registry.entries.map(entry => entry.createdAt));
  return { schema_version: SCHEMA_VERSION, generated_at: stamp(generated), downloads };
}
