// Keeps exactly one Gumdum Realm Book in each player's inventory. Adapted from gumdum/smp
// addons/gumdum-smp/BP/scripts/smp/realm-book.js (same item id, name, and drop handling).
// The book's colour shows the player's mode (Gumdum, 2026-12-06): red in Hardcore, green in
// Survival, and the shared Gumdum book for anyone without islands.
import { CANONICAL_REALM_BOOK_ITEM_ID, REALM_BOOK_NAME } from '../../../application/ports/gumdum-shell-contract.js';

export const REALM_BOOK_BY_MODE = Object.freeze({
  survival: 'gumdum:realm_book_survival',
  hardcore: 'gumdum:realm_book_hardcore',
});
const REALM_BOOK_IDS = Object.freeze([CANONICAL_REALM_BOOK_ITEM_ID, ...Object.values(REALM_BOOK_BY_MODE)]);

// The book for a mode, or the shared one without a run.
export function realmBookIdFor(mode) {
  return REALM_BOOK_BY_MODE[mode] ?? CANONICAL_REALM_BOOK_ITEM_ID;
}

const REALM_BOOK_LORE = Object.freeze(['Gumdum Add-Ons launcher', 'Skyblock settings and more']);

export function createRealmBookInventory({ ItemStack, ItemLockMode }) {
  function container(player) {
    try {
      return player?.getComponent('minecraft:inventory')?.container;
    } catch {
      return undefined;
    }
  }

  function isRealmBook(item) {
    return REALM_BOOK_IDS.includes(item?.typeId);
  }

  function createBook(typeId) {
    const item = new ItemStack(typeId, 1);
    try {
      item.nameTag = REALM_BOOK_NAME;
      item.setLore([...REALM_BOOK_LORE]);
      item.lockMode = ItemLockMode.none;
      item.keepOnDeath = true;
    } catch {}
    return item;
  }

  // Hotbar slots from the right first, then the main inventory.
  function preferredEmptySlot(inventory) {
    const order = [
      ...Array.from({ length: Math.min(9, inventory.size) }, (_, index) => 8 - index),
      ...Array.from({ length: Math.max(0, inventory.size - 9) }, (_, index) => index + 9),
    ];
    return order.find(slot => !inventory.getItem(slot));
  }

  // One book, of the colour for `mode`; a book of another colour is swapped in its own slot.
  function ensure(player, mode = null) {
    const inventory = container(player);
    if (!inventory) {
      return false;
    }
    const wanted = realmBookIdFor(mode);
    const slots = [];
    for (let slot = 0; slot < inventory.size; slot += 1) {
      if (isRealmBook(inventory.getItem(slot))) {
        slots.push(slot);
      }
    }
    if (!slots.length) {
      const empty = preferredEmptySlot(inventory);
      if (empty === undefined) {
        return false;
      }
      inventory.setItem(empty, createBook(wanted));
      return true;
    }
    const keep = slots.find(slot => inventory.getItem(slot)?.typeId === wanted) ?? slots[0];
    for (const extra of slots.filter(slot => slot !== keep)) {
      inventory.setItem(extra, undefined);
    }
    if (inventory.getItem(keep)?.typeId !== wanted) {
      inventory.setItem(keep, createBook(wanted));
    }
    return true;
  }

  // Deletes a dropped Realm Book; its owner gets a fresh one from ensure().
  function removeIfDropped(entity) {
    try {
      if (entity?.typeId === 'minecraft:item' && isRealmBook(entity.getComponent('minecraft:item')?.itemStack)) {
        entity.remove();
        return true;
      }
    } catch {}
    return false;
  }

  return Object.freeze({ ensure, isRealmBook, removeIfDropped });
}
