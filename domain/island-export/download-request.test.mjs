import test from 'node:test';
import assert from 'node:assert/strict';

import {
  codeFrom, codeHashInput, normalizeCode, snapshotNights, downloadChoices, emptyDownloadRecord, normalizeDownloadRecord,
  requestDownload, cancelDownload, liveRequest, codesLeftToday, CODE_ALPHABET, CODES_PER_DAY, CODE_LIFETIME_MS, NIGHTS_OFFERED,
} from './download-request.js';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
// 2026-12-10 20:00 UTC: today's 09:00 UTC copy is ready.
const NOW = Date.UTC(2026, 11, 10, 20, 0);
const choices = downloadChoices({ playerId: 'p', playerName: 'Pat', teams: [] });
const ask = (record, extra = {}) => requestDownload(record, { ownerId: 'p', mode: 'survival', day: '2026-12-09', code: 'ABCD-EFGH', now: NOW, choices, ...extra });

test('a code is eight letters from the unambiguous alphabet, split in two, whatever the random numbers', () => {
  assert.equal(codeFrom([0, 0, 0, 0, 0.999999, 0.999999, 0.5, 0.25]), 'AAAA-99SJ');
  for (let seed = 0; seed < 200; seed += 1) {
    const code = codeFrom(Array.from({ length: 8 }, (_, i) => ((seed * 37 + i * 11) % 100) / 100));
    assert.match(code, /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
  }
  assert.doesNotMatch(CODE_ALPHABET, /[01OI]/);
  assert.throws(() => codeFrom([0.1, 0.2]), { code: 'bad_random' });
  assert.throws(() => codeFrom(Array(8).fill(1)), { code: 'bad_random' });
});

test('a typed code is read whatever its case, spaces, or dashes; anything else is not a code', () => {
  assert.equal(normalizeCode(' abcd efgh '), 'ABCD-EFGH');
  assert.equal(normalizeCode('ABCDEFGH'), 'ABCD-EFGH');
  assert.equal(normalizeCode('ABCD-EFG0'), null);
  assert.equal(normalizeCode('ABCD-EFG'), null);
  assert.equal(normalizeCode(null), null);
});

test('seven nights are offered, newest first, and today\'s only once its copy is ready', () => {
  const evening = snapshotNights(NOW);
  assert.equal(evening.length, NIGHTS_OFFERED);
  assert.deepEqual(evening.map(night => night.day), ['2026-12-10', '2026-12-09', '2026-12-08', '2026-12-07', '2026-12-06', '2026-12-05', '2026-12-04']);
  assert.deepEqual(evening.map(night => night.back), [0, 1, 2, 3, 4, 5, 6]);
  assert.equal(snapshotNights(Date.UTC(2026, 11, 10, 9, 5))[0].day, '2026-12-09');
  assert.equal(snapshotNights(Date.UTC(2026, 11, 10, 9, 15))[0].day, '2026-12-10');
  assert.equal(snapshotNights(Date.UTC(2027, 0, 1, 2, 0))[0].day, '2026-12-31');
});

test('a player may download their own islands and a team\'s where they are a co-owner, never a plain member\'s', () => {
  const teams = [
    { ownerId: 'o1', ownerName: 'Owner One', members: [{ playerId: 'p', role: 'co_owner' }] },
    { ownerId: 'o2', ownerName: 'Owner Two', members: [{ playerId: 'p', role: 'member' }] },
    { ownerId: 'o3', ownerName: 'Owner Three', members: [{ playerId: 'q', role: 'co_owner' }] },
    { ownerId: 'o1', ownerName: 'Owner One', members: [{ playerId: 'p', role: 'co_owner' }] },
  ];
  const list = downloadChoices({ playerId: 'p', playerName: 'Pat', teams });
  assert.deepEqual(list.map(choice => [choice.ownerId, choice.own]), [['p', true], ['o1', false]]);
  assert.throws(() => ask(emptyDownloadRecord('p'), { ownerId: 'o2', choices: list }), { code: 'not_your_islands' });
  const { request } = ask(emptyDownloadRecord('p'), { ownerId: 'o1', choices: list });
  assert.equal(request.ownerName, 'Owner One');
});

test('a request carries the code, whose islands, the mode, and the night, and lasts a day', () => {
  const { record, request, replaced } = ask(emptyDownloadRecord('p'), { code: 'abcd efgh', mode: 'hardcore' });
  assert.deepEqual({ ...request }, {
    code: 'ABCD-EFGH', ownerId: 'p', ownerName: 'Pat', mode: 'hardcore', day: '2026-12-09',
    createdAt: NOW, expiresAt: NOW + CODE_LIFETIME_MS, cancelledAt: null,
  });
  assert.equal(replaced, null);
  assert.equal(liveRequest(record, NOW + DAY - 1).code, 'ABCD-EFGH');
  assert.equal(liveRequest(record, NOW + DAY), null);
});

test('a bad mode, a night no longer kept, or a bad code is refused', () => {
  const record = emptyDownloadRecord('p');
  assert.throws(() => ask(record, { mode: 'creative' }), { code: 'bad_mode' });
  assert.throws(() => ask(record, { day: '2026-12-03' }), { code: 'bad_night' });
  assert.throws(() => ask(record, { day: '2026-12-11' }), { code: 'bad_night' });
  assert.throws(() => ask(record, { code: 'nope' }), { code: 'bad_code' });
});

test('a new code replaces the last, and only so many codes can be made in a day', () => {
  let record = emptyDownloadRecord('p');
  const first = ask(record, { code: 'AAAA-AAAA' });
  record = first.record;
  const second = requestDownload(record, { ownerId: 'p', mode: 'survival', day: '2026-12-10', code: 'BBBB-BBBB', now: NOW + HOUR, choices });
  assert.equal(second.replaced.code, 'AAAA-AAAA');
  record = second.record;
  assert.equal(liveRequest(record, NOW + HOUR).code, 'BBBB-BBBB');
  assert.equal(record.requests.find(request => request.code === 'AAAA-AAAA').cancelledAt, NOW + HOUR);
  record = ask(record, { code: 'CCCC-CCCC', now: NOW + 2 * HOUR }).record;
  assert.equal(codesLeftToday(record, NOW + 2 * HOUR), 0);
  assert.throws(() => ask(record, { code: 'DDDD-DDDD', now: NOW + 3 * HOUR }), { code: 'too_many_codes' });
  // A day after the first, one code is free again; old ones drop out of the record.
  const later = ask(record, { code: 'DDDD-DDDD', now: NOW + DAY, day: '2026-12-10' });
  assert.equal(codesLeftToday(later.record, NOW + DAY), 0);
  assert.equal(later.replaced.code, 'CCCC-CCCC');
  assert.deepEqual(later.record.requests.map(request => request.code), ['BBBB-BBBB', 'CCCC-CCCC', 'DDDD-DDDD']);
  assert.equal(CODES_PER_DAY, 3);
});

test('cancelling withdraws the live code and still counts it', () => {
  const { record } = ask(emptyDownloadRecord('p'));
  const result = cancelDownload(record, NOW + HOUR);
  assert.equal(result.cancelled.code, 'ABCD-EFGH');
  assert.equal(liveRequest(result.record, NOW + HOUR), null);
  assert.equal(codesLeftToday(result.record, NOW + HOUR), CODES_PER_DAY - 1);
  const again = cancelDownload(result.record, NOW + HOUR);
  assert.equal(again.cancelled, null);
  assert.equal(again.record, result.record);
});

test('a saved record reads back the same, and damaged requests are dropped', () => {
  const { record } = ask(emptyDownloadRecord('p'));
  assert.deepEqual(normalizeDownloadRecord(JSON.parse(JSON.stringify(record))), record);
  const damaged = normalizeDownloadRecord({ playerId: 'p', requests: [{ code: 'bad' }, { ...record.requests[0], mode: 'creative' }, record.requests[0]] });
  assert.equal(damaged.requests.length, 1);
  assert.equal(normalizeDownloadRecord({ requests: [] }), null);
});

test('the contract hashes a code upper-cased, without its dash', () => {
  assert.equal(codeHashInput('K7QF-M2XP'), 'K7QFM2XP');
  assert.equal(codeHashInput(' k7qf m2xp '), 'K7QFM2XP');
  for (const bad of ['', 'K7QF-M2X', 'K0QF-M2XP', null]) {
    assert.equal(codeHashInput(bad), null, String(bad));
  }
});
