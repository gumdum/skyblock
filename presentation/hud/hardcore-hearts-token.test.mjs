// The script's hidden title and the resource pack's UI must agree on every fragment.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { encodeHeartRow, FILL_CODES, EMPTY_CODE, HEARTS_MARKER, HEARTS_OFF, TITLE_MARKER, slotFragment } from './hardcore-hearts-token.js';
import { heartRow } from '../../domain/hardcore-hearts/heart-row.js';

const ui = name => JSON.parse(readFileSync(new URL(`../../infrastructure/packaging/addons/gumdum_skyblock_hardcore_hearts/resource-pack/ui/${name}`, import.meta.url), 'utf8'));
const hearts = ui('gumdum_skyblock_hearts.json');
const hud = ui('hud_screen.json');

const TEXTURES = {
  normal: { full: 'textures/ui/hardcore/heart', half: 'textures/ui/hardcore/heart_half' },
  poison: { full: 'textures/ui/hardcore/poison_heart', half: 'textures/ui/hardcore/poison_heart_half' },
  wither: { full: 'textures/ui/hardcore/wither_heart', half: 'textures/ui/hardcore/wither_heart_half' },
};

// Mimics the JSON UI visibility test: (not ((title - fragment) = title)).
function visibleTextures(slot, title) {
  return hearts[`heart_slot_${slot}`].controls
    .map(control => Object.values(control)[0])
    .filter(control => control.bindings)
    .filter(control => {
      const fragment = /'([^']+)'/.exec(control.bindings[1].source_property_name)[1];
      return title.includes(fragment);
    })
    .map(control => control.texture);
}

test('every heart kind and fill shows exactly the matching vanilla hardcore texture', () => {
  for (const kind of Object.keys(FILL_CODES)) {
    const vitals = { health: 7, maxHealth: 20, poisoned: kind === 'poison', withered: kind === 'wither', absorbing: false };
    const title = encodeHeartRow(heartRow({ mode: 'hardcore', vitals }));
    assert.ok(title.startsWith(HEARTS_MARKER));
    assert.deepEqual(visibleTextures(0, title), [TEXTURES[kind].full]);
    assert.deepEqual(visibleTextures(3, title), [TEXTURES[kind].half]);
    assert.deepEqual(visibleTextures(4, title), [], 'empty hearts show only the background');
    assert.ok(title.includes(slotFragment(9, EMPTY_CODE)));
  }
});

test('the title draws nothing without the pack: only formatting codes, never obfuscated', () => {
  const titles = [encodeHeartRow(null)];
  for (const kind of Object.keys(FILL_CODES)) {
    for (const health of [0, 1, 7, 20]) {
      const vitals = { health, maxHealth: 20, poisoned: kind === 'poison', withered: kind === 'wither', absorbing: false };
      titles.push(encodeHeartRow(heartRow({ mode: 'hardcore', vitals })));
    }
  }
  for (const title of titles) {
    assert.equal(title.replace(/§./gu, ''), '', `${title} has visible text`);
    assert.ok(!title.includes('§k'), `${title} would obfuscate`);
  }
});

test('the pack hides titles and vanilla hearts on exactly the script markers', () => {
  const marker = /'([^']+)'/;
  assert.equal(marker.exec(hud['hud_title_text/title_frame'].bindings[1].source_property_name)[1], TITLE_MARKER);
  assert.equal(marker.exec(hud.heart_renderer.bindings[2].source_property_name)[1], HEARTS_MARKER);
  assert.ok(HEARTS_OFF.startsWith(TITLE_MARKER) && !HEARTS_OFF.startsWith(HEARTS_MARKER));
  assert.equal(encodeHeartRow(null), HEARTS_OFF);
});
