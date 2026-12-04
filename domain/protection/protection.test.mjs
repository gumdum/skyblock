import test from 'node:test';
import assert from 'node:assert/strict';

import { claimSlotAt, decideAlteration, ClaimDecision, isAllowed } from './island-claims.js';
import { emptyTrustList, trustPlayer, untrustPlayer, trustedIds, MAX_TRUSTED, normalizeTrustList } from './trust-list.js';
import { slotCenter } from '../island-grid/archipelago-slots.js';

test('claims cover the overworld slot squares but never the lobby, the Nether, or the End', () => {
  const centre = slotCenter(3);
  assert.equal(claimSlotAt({ x: centre.x + 200, y: 70, z: centre.z - 150 }, 'minecraft:overworld'), 3);
  assert.equal(claimSlotAt({ x: 2, y: 64, z: 2 }, 'minecraft:overworld'), null);
  assert.equal(claimSlotAt(centre, 'minecraft:nether'), null);
  assert.equal(claimSlotAt(centre, 'minecraft:the_end'), null);
});

test('only the owner and trusted players may alter a live claim', () => {
  const claim = { ownerId: 'owner', retired: false };
  assert.equal(decideAlteration({ actorId: 'owner', claim }), ClaimDecision.OWNER);
  assert.equal(decideAlteration({ actorId: 'friend', claim, trustedIds: ['friend'] }), ClaimDecision.TRUSTED);
  assert.equal(decideAlteration({ actorId: 'stranger', claim, trustedIds: ['friend'] }), ClaimDecision.DENIED);
  assert.equal(isAllowed(ClaimDecision.DENIED), false);
  assert.equal(decideAlteration({ actorId: 'stranger', claim: null }), ClaimDecision.OPEN);
  const retired = { ownerId: 'owner', retired: true };
  assert.equal(decideAlteration({ actorId: 'stranger', claim: retired }), ClaimDecision.LOCKED, 'retired islands are locked');
  assert.equal(decideAlteration({ actorId: 'owner', claim: retired }), ClaimDecision.LOCKED, 'even for their old owner');
  assert.equal(decideAlteration({ actorId: 'friend', claim: retired, trustedIds: ['friend'] }), ClaimDecision.LOCKED);
  assert.equal(isAllowed(ClaimDecision.LOCKED), false);
});

test('trust lists refuse self, duplicates, and overflow, and survive a round trip', () => {
  let list = emptyTrustList('owner');
  list = trustPlayer(list, { playerId: 'a', name: 'Ann' });
  assert.deepEqual(trustedIds(list), ['a']);
  assert.throws(() => trustPlayer(list, { playerId: 'owner', name: 'Me' }), { code: 'trust_self' });
  assert.throws(() => trustPlayer(list, { playerId: 'a', name: 'Ann' }), { code: 'already_trusted' });
  for (let index = 1; index < MAX_TRUSTED; index += 1) {
    list = trustPlayer(list, { playerId: `p${index}`, name: `P${index}` });
  }
  assert.throws(() => trustPlayer(list, { playerId: 'late', name: 'Late' }), { code: 'trust_list_full' });
  list = untrustPlayer(list, 'a');
  assert.ok(!trustedIds(list).includes('a'));
  assert.throws(() => untrustPlayer(list, 'a'), { code: 'not_trusted' });
  assert.deepEqual(normalizeTrustList(JSON.parse(JSON.stringify(list))), list);
});
