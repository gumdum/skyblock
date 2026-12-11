import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

import { createIslandDownloads, DOWNLOAD_EVENT, DOWNLOAD_CANCEL_EVENT } from './island-downloads/island-downloads.js';
import { normalizeDownloadRecord, CODES_PER_DAY } from '../../domain/island-export/download-request.js';

const HOUR = 60 * 60 * 1000;
const PAT = Object.freeze({ id: 'p', name: 'Pat' });
// The contract's code hash: SHA-256 of the code upper-cased without its dash.
const hash = code => createHash('sha256').update(code.replace('-', '')).digest('hex');

function repository(keyOf, normalize = value => value) {
  const map = new Map();
  return { map, get: key => map.get(key) ?? null, save: value => map.set(keyOf(value), normalize(value)), all: () => [...map.values()] };
}

function setup() {
  const state = { now: Date.UTC(2026, 11, 10, 20, 0), reports: [], numbers: [] };
  const records = repository(record => record.playerId, value => normalizeDownloadRecord(JSON.parse(JSON.stringify(value))));
  const downloads = createIslandDownloads({
    downloadRecords: records,
    teamFacts: repository(fact => fact.ownerId),
    playerFacts: repository(fact => fact.playerId),
    random: { next: () => state.numbers.shift() ?? 0 },
    time: { now: () => state.now },
    hasher: { sha256: text => createHash('sha256').update(text).digest('hex') },
    reporter: { report: event => state.reports.push(event) },
  });
  return { state, downloads, records };
}

test('the page starts on the mode the player plays, offers seven nights, and their own islands', () => {
  const { downloads } = setup();
  downloads.recordPlayer({ playerId: 'p', name: 'Pat', active: true, mode: 'hardcore', slot: 3, run: 1 });
  const status = downloads.status(PAT);
  assert.equal(status.modes.chosen, 'hardcore');
  assert.deepEqual(status.modes.offered, ['survival', 'hardcore']);
  assert.equal(status.nights.length, 7);
  assert.equal(status.nights[0].day, '2026-12-10');
  assert.deepEqual(status.choices.map(choice => choice.ownerId), ['p']);
  assert.equal(status.live, null);
  assert.equal(status.codesLeft, CODES_PER_DAY);
});

test('a code is made from the random port, saved, and reported for the exporter only as its hash', () => {
  const { state, downloads, records } = setup();
  state.numbers = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7];
  const made = downloads.request(PAT, { ownerId: 'p', mode: 'survival', day: '2026-12-09' });
  assert.equal(made.code, 'ADGK-NSVY');
  assert.equal(records.get('p').requests.length, 1);
  assert.deepEqual(state.reports, [{
    event: DOWNLOAD_EVENT, codeSha256: hash('ADGK-NSVY'), requesterId: 'p', requesterName: 'Pat', ownerId: 'p', ownerName: 'Pat',
    mode: 'survival', day: '2026-12-09', createdAt: state.now, expiresAt: state.now + 24 * HOUR,
  }]);
  assert.equal(state.reports[0].codeSha256, 'e588a794ff5e856415271c7b8cc7ce36936c51eb555df7b954cab55caad242ee');
  assert.ok(!JSON.stringify(state.reports).includes('ADGK'), 'the plain code is never reported');
  assert.equal(downloads.status(PAT).live.code, 'ADGK-NSVY');
});

test('a co-owner may take their team\'s islands; a refused request saves and reports nothing', () => {
  const { state, downloads, records } = setup();
  downloads.recordTeam({ ownerId: 'o', ownerName: 'Olive', members: [{ playerId: 'p', name: 'Pat', role: 'co_owner' }] });
  downloads.recordTeam({ ownerId: 'm', ownerName: 'Max', members: [{ playerId: 'p', name: 'Pat', role: 'member' }] });
  assert.deepEqual(downloads.status(PAT).choices.map(choice => choice.ownerId), ['p', 'o']);
  assert.throws(() => downloads.request(PAT, { ownerId: 'm', mode: 'survival', day: '2026-12-10' }), { code: 'not_your_islands' });
  assert.equal(records.get('p'), null);
  assert.deepEqual(state.reports, []);
  const made = downloads.request(PAT, { ownerId: 'o', mode: 'hardcore', day: '2026-12-10' });
  assert.equal(made.ownerName, 'Olive');
  assert.equal(state.reports[0].ownerId, 'o');
});

test('a new code reports the old one withdrawn, and so does cancelling', () => {
  const { state, downloads } = setup();
  state.numbers = Array(8).fill(0);
  downloads.request(PAT, { ownerId: 'p', mode: 'survival', day: '2026-12-10' });
  state.now += HOUR;
  state.numbers = Array(8).fill(0.5);
  downloads.request(PAT, { ownerId: 'p', mode: 'hardcore', day: '2026-12-10' });
  assert.deepEqual(state.reports.map(report => [report.event, report.codeSha256]), [
    [DOWNLOAD_EVENT, hash('AAAA-AAAA')], [DOWNLOAD_CANCEL_EVENT, hash('AAAA-AAAA')], [DOWNLOAD_EVENT, hash('SSSS-SSSS')],
  ]);
  state.now += HOUR;
  assert.equal(downloads.cancel(PAT).code, 'SSSS-SSSS');
  assert.deepEqual(state.reports.at(-1), { event: DOWNLOAD_CANCEL_EVENT, codeSha256: hash('SSSS-SSSS'), requesterId: 'p', at: state.now });
  assert.equal(downloads.cancel(PAT), null);
  assert.equal(state.reports.length, 4);
  assert.equal(downloads.status(PAT).codesLeft, CODES_PER_DAY - 2);
});
