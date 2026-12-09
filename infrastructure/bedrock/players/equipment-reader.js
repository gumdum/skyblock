// Reads what a player is wearing and holding for their score sheet: the six equipment slots only,
// never the inventory, and never an item's custom name. Read-only, so it is safe in before-events
// (a player who is leaving).
export const EQUIPMENT_SLOTS = Object.freeze({
  head: 'Head', chest: 'Chest', legs: 'Legs', feet: 'Feet', mainhand: 'Mainhand', offhand: 'Offhand',
});

function describe(item) {
  let enchantments = [];
  try {
    enchantments = (item.getComponent('minecraft:enchantable')?.getEnchantments() ?? [])
      .map(entry => ({ id: entry?.type?.id ?? String(entry?.type ?? ''), level: entry?.level }));
  } catch {
    enchantments = [];
  }
  let damage = null;
  let maxDurability = null;
  try {
    const durability = item.getComponent('minecraft:durability');
    if (durability) {
      damage = durability.damage;
      maxDurability = durability.maxDurability;
    }
  } catch {
    // An item that cannot wear out.
  }
  return { typeId: item.typeId, amount: item.amount, enchantments, damage, maxDurability };
}

// { head, chest, legs, feet, mainhand, offhand } of raw items (null when empty), and the level.
export function readLiveState(player) {
  const equippable = player.getComponent('minecraft:equippable');
  const slots = {};
  for (const [key, slot] of Object.entries(EQUIPMENT_SLOTS)) {
    let item = null;
    try {
      item = equippable?.getEquipment(slot) ?? null;
    } catch {
      item = null;
    }
    slots[key] = item ? describe(item) : null;
  }
  return { xpLevel: Number.isInteger(player.level) ? player.level : 0, slots };
}
