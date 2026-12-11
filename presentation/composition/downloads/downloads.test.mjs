// Runs gumdum_skyblock_main and gumdum_skyblock_downloads together against a fake Bedrock: the
// Download My Islands page in the Realm Book, a code made and reported for the exporter, a
// co-owner choosing their team's islands, and a code withdrawn.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { createHash } from 'node:crypto';

register('../test-support/fake-loader.mjs', import.meta.url);

const fake = await import('@minecraft/server');
const { REPORT_PREFIX } = await import('../../../infrastructure/server/report-line.js');
const { TEAM_FACT_ROUTE } = await import('../../../application/ports/skyblock-companion-contract.js');
const realLog = console.log;
const realWarn = console.warn;
const lines = [];
const warnings = [];
console.log = (...args) => lines.push(args.join(' '));
console.warn = (...args) => warnings.push(args.join(' '));
await import('../main.js');
await import('./main.js');

fake.system.beforeEvents.startup.fire({ customCommandRegistry: { registerCommand: () => {} } });
fake.world.afterEvents.worldLoad.fire({});

async function until(predicate, limit = 3000) {
  for (let tick = 0; tick < limit; tick += 1) {
    if (predicate()) {
      return;
    }
    await fake.advanceTicks(1);
  }
  throw new Error('condition not reached');
}

const plain = text => String(text ?? '').replace(/§./g, '');
const buttonsOf = form => form.parts.filter(part => part.type === 'button').map(part => plain(part.args[0]).split('\n')[0]);
const hash = code => createHash('sha256').update(code.replace('-', '')).digest('hex');
const codeShownTo = player => player.messages.map(plain).join('\n').match(/[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}/g)?.at(-1);
const reports = event => lines.filter(line => line.startsWith(REPORT_PREFIX))
  .map(line => JSON.parse(line.slice(line.indexOf('{'))))
  .filter(report => report.event === event);
let pat;
let sam;
let hubLabels;

function openBook(player) {
  const book = player.items.find(item => item?.typeId?.startsWith('gumdum:realm_book'));
  fake.world.afterEvents.itemUse.fire({ itemStack: book, source: player });
}

test('players join, and the Realm Book lists Download My Islands', async () => {
  pat = fake.createPlayer('-1', 'Pat');
  sam = fake.createPlayer('-2', 'Sam');
  fake.players.push(pat, sam);
  fake.formAnswers.push({ selection: 0 });
  fake.world.afterEvents.playerSpawn.fire({ player: pat, initialSpawn: true });
  await until(() => Math.hypot(pat.location.x, pat.location.z) > 500);
  fake.formAnswers.push({ selection: 0 });
  fake.world.afterEvents.playerSpawn.fire({ player: sam, initialSpawn: true });
  await until(() => sam.messages.some(text => text.includes('Building your home island')));
  await until(() => lines.some(line => line.includes('Gumdum Skyblock Downloads 0.1.1 ready.')), 10);
  fake.formAnswers.push('close');
  openBook(pat);
  await until(() => fake.shownForms.some(form => form.title.includes('Gumdum Realm Book')));
  hubLabels = buttonsOf(fake.shownForms.findLast(form => form.title.includes('Gumdum Realm Book')));
  assert.ok(hubLabels.includes('Download My Islands'), hubLabels.join(', '));
});

test('a code is made for the player\'s own islands and reported for the exporter', async () => {
  const shown = fake.shownForms.length;
  // Book -> Download My Islands -> Get a Download Code -> (Hardcore, the night before) -> page -> close.
  fake.formAnswers.push({ selection: hubLabels.indexOf('Download My Islands') }, { selection: 0 }, { formValues: [1, 1] }, 'close');
  openBook(pat);
  await until(() => pat.messages.some(text => plain(text).includes('Your download code is')));
  const choose = fake.shownForms.slice(shown).find(form => form.title.includes('Get a Download Code'));
  assert.equal(choose.parts.filter(part => part.type === 'dropdown').length, 2, 'no "whose islands" for a player with only their own');
  const [made] = reports('island_download');
  const code = codeShownTo(pat);
  assert.match(code, /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
  assert.equal(made.codeSha256, hash(code), 'the log carries the code\'s hash');
  assert.equal(made.code, undefined);
  assert.ok(!lines.some(line => line.includes(code)), 'the plain code is in no log line');
  assert.equal(made.requesterId, pat.id);
  assert.equal(made.ownerId, pat.id);
  assert.equal(made.mode, 'hardcore');
  assert.match(made.day, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(made.expiresAt - made.createdAt, 24 * 60 * 60 * 1000);

  await until(() => fake.shownForms.at(-1).title.includes('Download My Islands'), 20);
  const page = fake.shownForms.at(-1);
  assert.ok(plain(page.parts.find(part => part.type === 'body').args[0]).includes(code));
  assert.deepEqual(buttonsOf(page), ['New Code', 'Withdraw This Code', 'Back']);
});

test('a co-owner may pick their team\'s islands', async () => {
  fake.system.sendScriptEvent(TEAM_FACT_ROUTE, JSON.stringify({ ownerId: pat.id, ownerName: 'Pat', members: [{ playerId: sam.id, name: 'Sam', role: 'co_owner' }] }));
  const shown = fake.shownForms.length;
  fake.formAnswers.push({ selection: hubLabels.indexOf('Download My Islands') }, { selection: 0 }, { formValues: [1, 0, 0] }, 'close');
  openBook(sam);
  await until(() => sam.messages.some(text => plain(text).includes('Your download code is')));
  const choose = fake.shownForms.slice(shown).find(form => form.title.includes('Get a Download Code'));
  const whose = choose.parts.find(part => part.type === 'dropdown');
  assert.deepEqual(whose.args[1].map(plain), ['My islands', "Pat's islands (co-owner)"]);
  const made = reports('island_download').at(-1);
  assert.equal(made.requesterId, sam.id);
  assert.equal(made.ownerId, pat.id);
  assert.equal(made.mode, 'survival');
});

test('withdrawing a code reports it, and the page offers a code again', async () => {
  const code = codeShownTo(pat);
  assert.equal(hash(code), reports('island_download')[0].codeSha256);
  const pages = () => fake.shownForms.filter(form => form.player === 'Pat' && form.title.includes('Download My Islands')).length;
  const before = pages();
  fake.formAnswers.push({ selection: hubLabels.indexOf('Download My Islands') }, { selection: 1 }, 'close');
  openBook(pat);
  await until(() => pat.messages.some(text => plain(text).includes(`Code ${code} withdrawn`)));
  assert.deepEqual(reports('island_download_cancel').map(report => [report.codeSha256, report.requesterId]), [[hash(code), pat.id]]);
  await until(() => pages() === before + 2, 20);
  assert.deepEqual(buttonsOf(fake.shownForms.findLast(form => form.title.includes('Download My Islands'))), ['Get a Download Code', 'Back']);
  assert.deepEqual(warnings.filter(text => text.includes('Downloads')), []);
  console.log = realLog;
  console.warn = realWarn;
});
