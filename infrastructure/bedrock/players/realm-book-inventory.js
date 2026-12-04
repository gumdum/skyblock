// Keeps exactly one Gumdum Realm Book in each player's inventory. Adapted from gumdum/smp
// addons/gumdum-smp/BP/scripts/smp/realm-book.js (same item id, name, and drop handling).
import { CANONICAL_REALM_BOOK_ITEM_ID, REALM_BOOK_NAME } from '../../../application/ports/gumdum-shell-contract.js';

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
    return item?.typeId === CANONICAL_REALM_BOOK_ITEM_ID;
  }

  function createBook() {
    const item = new ItemStack(CANONICAL_REALM_BOOK_ITEM_ID, 1);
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

  function ensure(player) {
    const inventory = container(player);
    if (!inventory) {
      return false;
    }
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
      inventory.setItem(empty, createBook());
      return true;
    }
    for (const extra of slots.slice(1)) {
      inventory.setItem(extra, undefined);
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
