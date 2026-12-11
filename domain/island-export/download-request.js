// Asking for an island download: a player picks whose islands, Survival or Hardcore, and which
// night's copy, and gets a one-time code to enter on gumdum.com. The server's exporter builds the
// file from that night's snapshot (export-plan.js); the website hands it over when the code matches.
//
// A player may download their own islands, and those of a team where they are a co-owner. A plain
// member may not take the owner's islands (Gumdum, 2026-12-10).
// A code lasts a day; making a new one replaces the last, and a player may make CODES_PER_DAY a day.
import { DomainError } from '../shared/errors/domain-error.js';
import { TeamRole } from '../protection/team-roster.js';
import { DownloadMode, SNAPSHOT_KEEP_DAYS } from './export-plan.js';

const DAY_MS = 24 * 60 * 60 * 1000;
// No 0/O, 1/I: a code is read off the screen and typed on a phone.
export const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 8;
export const CODE_LIFETIME_MS = DAY_MS;
export const CODES_PER_DAY = 3;
// The daily snapshot is taken at 09:00 UTC (3:00 Central); a night's copy is offered once it
// has had time to finish.
export const SNAPSHOT_HOUR_UTC = 9;
export const SNAPSHOT_READY_MINUTES = 15;
export const NIGHTS_OFFERED = SNAPSHOT_KEEP_DAYS;

const MODES = new Set(Object.values(DownloadMode));
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

// A code from CODE_LENGTH random numbers in [0, 1), as XXXX-XXXX.
export function codeFrom(numbers) {
  if (!Array.isArray(numbers) || numbers.length !== CODE_LENGTH || !numbers.every(n => Number.isFinite(n) && n >= 0 && n < 1)) {
    throw new DomainError('bad_random', 'A code needs ' + CODE_LENGTH + ' random numbers.');
  }
  const letters = numbers.map(n => CODE_ALPHABET[Math.floor(n * CODE_ALPHABET.length)]).join('');
  return `${letters.slice(0, 4)}-${letters.slice(4)}`;
}

// A typed code in its standard form, or null: case, spaces, and dashes do not matter.
export function normalizeCode(text) {
  const letters = String(text ?? '').toUpperCase().replace(/[\s-]/g, '');
  if (letters.length !== CODE_LENGTH || [...letters].some(letter => !CODE_ALPHABET.includes(letter))) {
    return null;
  }
  return `${letters.slice(0, 4)}-${letters.slice(4)}`;
}

// What is hashed for the skyblock-island-downloads-v1 contract: the code's eight characters,
// upper-cased, without the dash. Only the SHA-256 of this leaves the game (add-on 0.1.1,
// Gumdum, 2026-12-11), so no usable code is ever written to the server log.
export function codeHashInput(text) {
  const code = normalizeCode(text);
  return code ? code.replace('-', '') : null;
}

const isoDay = time => new Date(time).toISOString().slice(0, 10);

// The nights a player may pick, newest first: { day (the snapshot's UTC date), back (0 = newest) }.
export function snapshotNights(now) {
  const start = new Date(now);
  const readyToday = start.getUTCHours() * 60 + start.getUTCMinutes() >= SNAPSHOT_HOUR_UTC * 60 + SNAPSHOT_READY_MINUTES;
  const newest = Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate()) - (readyToday ? 0 : DAY_MS);
  return Object.freeze(Array.from({ length: NIGHTS_OFFERED }, (_, back) => Object.freeze({ day: isoDay(newest - back * DAY_MS), back })));
}

// Whose islands a player may download: their own first, then each team where they are a co-owner.
// teams: team facts ({ ownerId, ownerName, members: [{ playerId, role }] }).
export function downloadChoices({ playerId, playerName, teams = [] }) {
  const choices = [Object.freeze({ ownerId: playerId, ownerName: playerName, own: true })];
  for (const team of teams) {
    const coOwner = team?.members?.some(member => member.playerId === playerId && member.role === TeamRole.CO_OWNER);
    if (coOwner && team.ownerId !== playerId && !choices.some(choice => choice.ownerId === team.ownerId)) {
      choices.push(Object.freeze({ ownerId: team.ownerId, ownerName: team.ownerName, own: false }));
    }
  }
  return Object.freeze(choices);
}

export const emptyDownloadRecord = playerId => Object.freeze({ playerId, requests: Object.freeze([]) });

function normalizeRequest(source) {
  const code = normalizeCode(source?.code);
  if (!code || !MODES.has(source.mode) || !DAY_PATTERN.test(String(source.day)) || !Number.isFinite(source.createdAt)) {
    return null;
  }
  return Object.freeze({
    code,
    ownerId: String(source.ownerId ?? ''),
    ownerName: String(source.ownerName ?? ''),
    mode: source.mode,
    day: source.day,
    createdAt: source.createdAt,
    expiresAt: Number.isFinite(source.expiresAt) ? source.expiresAt : source.createdAt + CODE_LIFETIME_MS,
    cancelledAt: Number.isFinite(source.cancelledAt) ? source.cancelledAt : null,
  });
}

export function normalizeDownloadRecord(source) {
  const playerId = String(source?.playerId ?? '').trim();
  if (!playerId) {
    return null;
  }
  const requests = (Array.isArray(source.requests) ? source.requests : []).map(normalizeRequest).filter(Boolean);
  return Object.freeze({ playerId, requests: Object.freeze(requests) });
}

const isLive = (request, now) => request.cancelledAt === null && request.expiresAt > now;

// The player's code still in force, or null.
export function liveRequest(record, now) {
  return [...(record?.requests ?? [])].reverse().find(request => isLive(request, now)) ?? null;
}

// Codes made in the last day, cancelled or not.
export const codesMadeToday = (record, now) => (record?.requests ?? []).filter(request => now - request.createdAt < DAY_MS).length;
export const codesLeftToday = (record, now) => Math.max(0, CODES_PER_DAY - codesMadeToday(record, now));

const withRequests = (record, requests, now) =>
  Object.freeze({ playerId: record.playerId, requests: Object.freeze(requests.filter(request => now - request.createdAt < DAY_MS || isLive(request, now))) });

const cancelled = (request, now) => Object.freeze({ ...request, cancelledAt: now });

// A new code. Returns the record, the request, and the code it replaced (or null).
export function requestDownload(record, { ownerId, mode, day, code, now, choices }) {
  const choice = (choices ?? []).find(entry => entry.ownerId === ownerId);
  if (!choice) {
    throw new DomainError('not_your_islands', 'You can download your own islands, or a team\'s where you are a co-owner.');
  }
  if (!MODES.has(mode)) {
    throw new DomainError('bad_mode', 'Pick Survival or Hardcore.');
  }
  if (!snapshotNights(now).some(night => night.day === day)) {
    throw new DomainError('bad_night', 'That night\'s copy is not kept any more. Pick another.');
  }
  const standard = normalizeCode(code);
  if (!standard) {
    throw new DomainError('bad_code', 'Could not make a code. Try again.');
  }
  if (codesMadeToday(record, now) >= CODES_PER_DAY) {
    throw new DomainError('too_many_codes', `You can make ${CODES_PER_DAY} download codes a day. Use the one you have, or try again tomorrow.`);
  }
  const replaced = liveRequest(record, now);
  const request = Object.freeze({
    code: standard,
    ownerId: choice.ownerId,
    ownerName: choice.ownerName,
    mode,
    day,
    createdAt: now,
    expiresAt: now + CODE_LIFETIME_MS,
    cancelledAt: null,
  });
  const kept = record.requests.map(existing => (existing === replaced ? cancelled(existing, now) : existing));
  return Object.freeze({ record: withRequests(record, [...kept, request], now), request, replaced });
}

// Withdraws the live code. Returns the record and the code withdrawn (or null when there was none).
export function cancelDownload(record, now) {
  const live = liveRequest(record, now);
  if (!live) {
    return Object.freeze({ record, cancelled: null });
  }
  const requests = record.requests.map(existing => (existing === live ? cancelled(existing, now) : existing));
  return Object.freeze({ record: withRequests(record, requests, now), cancelled: live });
}
