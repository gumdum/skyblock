import test from 'node:test';
import assert from 'node:assert/strict';

import { createRealmBookInventory, realmBookIdFor } from './realm-book-inventory.js';

class ItemStack {
  constructor(typeId) {
    this.typeId = typeId;
  }

  setLore(lore) {
    this.lore = lore;
  }
}

function playerWith(items = {}) {
  const slots = new Map(Object.entries(items).map(([slot, typeId]) => [Number(slot), new ItemStack(typeId)]));
  const inventory = {
    size: 36,
    getItem: slot => slots.get(slot),
    setItem: (slot, item) => (item ? slots.set(slot, item) : slots.delete(slot)),
  };
  return { slots, player: { getComponent: () => ({ container: inventory }) } };
}

const books = slots => [...slots].filter(([, item]) => item.typeId.startsWith('gumdum:realm_book')).map(([slot, item]) => [slot, item.typeId]);

test('the Realm Book is red in Hardcore, green in Survival, and the shared book without islands', () => {
  const inventory = createRealmBookInventory({ ItemStack, ItemLockMode: { none: 'none' } });
  assert.equal(realmBookIdFor('hardcore'), 'gumdum:realm_book_hardcore');
  assert.equal(realmBookIdFor('survival'), 'gumdum:realm_book_survival');
  assert.equal(realmBookIdFor(null), 'gumdum:realm_book');

  const fresh = playerWith();
  inventory.ensure(fresh.player, 'survival');
  assert.deepEqual(books(fresh.slots), [[8, 'gumdum:realm_book_survival']], 'a new book goes to the right of the hotbar');

  // Going Hardcore swaps the book where the player keeps it.
  const moved = playerWith({ 3: 'gumdum:realm_book_survival', 0: 'minecraft:dirt' });
  inventory.ensure(moved.player, 'hardcore');
  assert.deepEqual(books(moved.slots), [[3, 'gumdum:realm_book_hardcore']]);
  assert.equal(moved.slots.get(0).typeId, 'minecraft:dirt');

  // Extras of any colour go; the one of the right colour stays.
  const many = playerWith({ 1: 'gumdum:realm_book', 5: 'gumdum:realm_book_hardcore', 9: 'gumdum:realm_book_survival' });
  inventory.ensure(many.player, 'hardcore');
  assert.deepEqual(books(many.slots), [[5, 'gumdum:realm_book_hardcore']]);

  // A Hardcore death or Start Over: back to the shared book until a mode is chosen.
  inventory.ensure(many.player, null);
  assert.deepEqual(books(many.slots), [[5, 'gumdum:realm_book']]);

  for (const id of ['gumdum:realm_book', 'gumdum:realm_book_survival', 'gumdum:realm_book_hardcore']) {
    assert.equal(inventory.isRealmBook(new ItemStack(id)), true, id);
  }
  assert.equal(inventory.isRealmBook(new ItemStack('minecraft:book')), false);
});
